/**
 * Live checks for four 2026-11-23 items the 2026-11-24 live pass could not
 * reach — backlog items **W-148**, **W-085**, **W-026** and **W-039**:
 *
 * 1. `w148`: File ▸ Export Code Map as Markdown… writes the map where the
 *    save dialog says: its heading, a section for every file with a line for
 *    every Node, and a second export byte-identical to the first. The native
 *    menu and dialog are out of CDP's reach, so the export is started by the
 *    dev-only SIGWINCH hook and the dialog answered by `writeHookAnswers`.
 * 2. `w085`: a project driller opened before but no longer among the ten
 *    Recent Projects lands in Code Map when opened through Open a folder (the
 *    native picker answered by the dev-only hook); a never-opened one, the
 *    control, lands in Health Audit.
 * 3. `w026`: on a map big enough to group (a generated four-community
 *    project), All Nodes → Grouped returns to the very viewport Grouped
 *    opened at.
 * 4. `w039`: a real Cloud run whose calls the e2e network guard refuses (a
 *    stand-in key from the dev-only hook, so the OS keychain is never
 *    touched) leaves "⚠ No summary — <reason>" on the card, and no backend
 *    notice in its place.
 *
 * `w148`, `w085` and `w039` need the dev-only e2e hooks (`apps/desktop/main/
 * e2e-hooks.ts`), which a packaged build never has; `w026` needs none.
 * Accessible locators only; `w026` reads React Flow's viewport transform,
 * which is a style, not an element to locate.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import type { Page } from 'playwright-core';

import { createCommunitiesFixture, createFixtureProject, writeHookAnswers } from '../fixtureProject';
import { realSleep } from '../harness';
import type { Journey } from '../journey';
import {
  canvas,
  cardGroup,
  closeProjectButton,
  eventually,
  landingStep,
  mapShowsStep,
  modeRadio,
  openFolderButton,
  openProjectStep,
  recentProjectButton,
  textOf,
  until,
} from './common';

// ---------------------------------------------------------------------------
// W-148
// ---------------------------------------------------------------------------

/** Where `w148` saves its two exports: a temp dir its `prepare` made (torn down with the run). */
let exportDir = '';

/** Waits for `file` to be written in full: present, ending in a newline, and the same size twice running. */
async function writtenFile(file: string): Promise<string> {
  let lastSize = -1;
  await until(
    async () => {
      if (!existsSync(file)) return false;
      const size = statSync(file).size;
      const settled = size > 0 && size === lastSize && readFileSync(file, 'utf8').endsWith('\n');
      lastSize = size;
      return settled;
    },
    `the export never wrote ${file}`,
  );
  return readFileSync(file, 'utf8');
}

/** Every `export function` the fixture's top-level `.ts` files declare, by file. */
function declaredFunctions(projectPath: string): Map<string, string[]> {
  const byFile = new Map<string, string[]>();
  for (const name of readdirSync(projectPath).filter((entry) => entry.endsWith('.ts')).sort()) {
    const source = readFileSync(path.join(projectPath, name), 'utf8');
    byFile.set(name, [...source.matchAll(/export function (\w+)/g)].map((match) => match[1]!));
  }
  return byFile;
}

/** The text of the `## <file>` section, up to the next one. */
function fileSection(markdown: string, file: string): string | undefined {
  const start = markdown.indexOf(`\n## ${file}\n`);
  if (start === -1) return undefined;
  const next = markdown.indexOf('\n## ', start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

export const w148: Journey = {
  id: 'w148',
  rows: ['W-148'],
  title: 'File ▸ Export Code Map as Markdown… (dev-only hook): heading, every Node by file, a re-export byte-identical',
  prepare: (env) => {
    exportDir = env.makeFixtureDir();
    return { projectPath: createFixtureProject(env.fixtureSource) };
  },
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'Export to a file the save dialog is answered with',
      run: async ({ userDataDir, triggerMapExport }) => {
        writeHookAnswers(userDataDir, { saveMapAs: path.join(exportDir, 'first.md') });
        await triggerMapExport();
        await writtenFile(path.join(exportDir, 'first.md'));
      },
    },
    {
      name: 'The file is the project’s Code Map: its heading, and a section for each file with a line for each Node',
      run: async ({ projectPath, projectName }) => {
        const markdown = readFileSync(path.join(exportDir, 'first.md'), 'utf8');
        const heading = markdown.split('\n', 1)[0];
        if (heading !== `# Code Map: ${projectName}`) throw new Error(`the first line is "${heading}"`);
        const declared = declaredFunctions(projectPath);
        const nodes = [...declared.values()].reduce((sum, names) => sum + names.length, 0);
        if (!markdown.includes(`${nodes} Nodes in ${declared.size} files`)) {
          throw new Error(`no "${nodes} Nodes in ${declared.size} files" in: ${markdown.split('\n')[2]}`);
        }
        for (const [file, names] of declared) {
          const section = fileSection(markdown, file);
          if (section === undefined) throw new Error(`no "## ${file}" section`);
          for (const name of names) {
            if (!section.includes(`- **\`${name}\`** (Function, lines `)) throw new Error(`${file}'s section has no line for ${name}`);
          }
        }
      },
    },
    {
      name: 'A second export of the same map is byte-identical',
      run: async ({ userDataDir, triggerMapExport }) => {
        writeHookAnswers(userDataDir, { saveMapAs: path.join(exportDir, 'second.md') });
        await triggerMapExport();
        const second = await writtenFile(path.join(exportDir, 'second.md'));
        const first = readFileSync(path.join(exportDir, 'first.md'));
        if (!first.equals(Buffer.from(second, 'utf8'))) throw new Error('the two exports differ');
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// W-085
// ---------------------------------------------------------------------------

/** `w085`'s control: a project driller has never opened. */
let neverOpenedProject = '';

/** Open a folder, with the native picker answered with `folder`; waits for the project to be open. */
async function openThroughPicker(page: Page, userDataDir: string, folder: string): Promise<void> {
  writeHookAnswers(userDataDir, { openFolder: folder });
  await openFolderButton(page).click();
  await closeProjectButton(page).waitFor({ state: 'visible' });
}

async function landsIn(page: Page, mode: 'Code Map' | 'Health Audit'): Promise<void> {
  await until(() => modeRadio(page, mode).isChecked(), `it did not land in ${mode}`);
  const other = mode === 'Code Map' ? 'Health Audit' : 'Code Map';
  if (await modeRadio(page, other).isChecked()) throw new Error(`${other} is checked too`);
}

export const w085: Journey = {
  id: 'w085',
  rows: ['W-085'],
  title: 'a project that fell off the ten Recent Projects lands in Code Map, a new one in Health Audit (dev-only picker hook)',
  prepare: (env) => {
    const projectPath = env.track(createFixtureProject(env.fixtureSource));
    neverOpenedProject = env.track(createFixtureProject(env.fixtureSource));
    const tenOthers = Array.from({ length: 10 }, () => env.makeFixtureDir());
    return { projectPath, seed: { knownProjects: [projectPath], listInRecent: false, extraRecentProjects: tenOthers } };
  },
  steps: [
    landingStep,
    {
      name: 'Recent Projects lists ten others, not the project',
      run: async ({ page, projectName }) => {
        const recent = page.getByRole('region', { name: 'Recent projects' }).getByRole('button', { name: /^driller-e2e-fixture-/ });
        await recent.first().waitFor({ state: 'visible' });
        const count = await recent.count();
        if (count < 10) throw new Error(`Recent Projects lists ${count}, not ten`);
        if ((await recentProjectButton(page, projectName).count()) !== 0) throw new Error('the project is still in Recent Projects');
      },
    },
    {
      name: 'Open a folder → the project: it lands in Code Map',
      run: async ({ page, userDataDir, projectPath }) => {
        await openThroughPicker(page, userDataDir, projectPath);
        await landsIn(page, 'Code Map');
      },
    },
    mapShowsStep('handleRequest'),
    {
      name: 'Control: Close project, Open a folder → a never-opened project: it lands in Health Audit',
      run: async ({ page, userDataDir }) => {
        await closeProjectButton(page).click();
        await openFolderButton(page).waitFor({ state: 'visible' });
        await openThroughPicker(page, userDataDir, neverOpenedProject);
        await landsIn(page, 'Health Audit');
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// W-026
// ---------------------------------------------------------------------------

const communityView = (page: Page) => page.getByRole('group', { name: 'Community view' });

/**
 * React Flow's viewport transform (`translate(…) scale(…)`), read off the
 * canvas: the one element inside it whose inline transform pans and zooms.
 */
const viewportTransform = (page: Page) =>
  canvas(page).evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const transform = (node as HTMLElement).style.transform;
      if (/^translate\(.*\) scale\(.*\)$/.test(transform)) return transform;
    }
    return '';
  });

/** The transform once it has stopped moving (three equal reads 250 ms apart: past the 300 ms animation). */
async function settledTransform(page: Page): Promise<string> {
  const reads: string[] = [];
  return eventually(
    async () => {
      reads.push(await viewportTransform(page));
      await realSleep(250);
      return reads.slice(-3);
    },
    (last) => last.length === 3 && last[0] !== '' && last.every((read) => read === last[0]),
    (last) => `the viewport never settled: ${last.join(' | ')}`,
  ).then((last) => last[0]!);
}

async function pressCommunityView(page: Page, view: 'Grouped' | 'All Nodes'): Promise<void> {
  const button = communityView(page).getByRole('button', { name: view, exact: true });
  await button.click();
  await until(async () => (await button.getAttribute('aria-pressed')) === 'true', `${view} never became pressed`);
}

/** `w026`: the transform Grouped opened at. */
let groupedOpening = '';

export const w026: Journey = {
  id: 'w026',
  rows: ['W-026'],
  title: 'on a four-community map, All Nodes → Grouped returns to the viewport Grouped opened at',
  prepare: () => ({ projectPath: createCommunitiesFixture() }),
  steps: [
    landingStep,
    openProjectStep,
    {
      name: 'The map opens Grouped, with the Grouped / All Nodes toggle',
      limitMs: 120_000,
      run: async ({ page }) => {
        await communityView(page).waitFor({ state: 'visible', timeout: 110_000 });
        const grouped = communityView(page).getByRole('button', { name: 'Grouped', exact: true });
        if ((await grouped.getAttribute('aria-pressed')) !== 'true') throw new Error('the map did not open Grouped');
        groupedOpening = await settledTransform(page);
      },
    },
    {
      name: 'All Nodes places a view of its own',
      run: async ({ page }) => {
        await pressCommunityView(page, 'All Nodes');
        await eventually(
          () => settledTransform(page),
          (now) => now !== groupedOpening,
          (now) => `All Nodes kept Grouped's view (${now})`,
        );
      },
    },
    {
      name: 'Grouped again: back at the very view it opened at',
      run: async ({ page }) => {
        await pressCommunityView(page, 'Grouped');
        await eventually(
          () => settledTransform(page),
          (now) => now === groupedOpening,
          (now) => `Grouped returned to ${now}, not ${groupedOpening}`,
        );
      },
    },
  ],
};

// ---------------------------------------------------------------------------
// W-039
// ---------------------------------------------------------------------------

/** A stand-in Cloud key: the e2e network guard refuses every call it would make. */
const STAND_IN_CLOUD_KEY = 'driller-e2e-not-a-key';

const FAILURE_LINE = /^⚠ No summary — The model call failed: .+/;

export const w039: Journey = {
  id: 'w039',
  rows: ['W-039'],
  title: 'a Cloud run the network guard refuses says "⚠ No summary — <reason>" on the card (dev-only key hook)',
  prepare: (env) => ({
    projectPath: createFixtureProject(env.fixtureSource),
    seed: { hookAnswers: { cloudKey: STAND_IN_CLOUD_KEY } },
  }),
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'With a key, no card says Cloud has none',
      run: async ({ page }) => {
        const notice = canvas(page).getByText('Cloud is selected but has no working API key', { exact: false });
        if ((await notice.count()) !== 0) throw new Error('a card still says Cloud has no key: the stand-in key was not taken');
      },
    },
    {
      name: 'A card says its summary failed, and why',
      limitMs: 180_000,
      run: async ({ page }) => {
        const failed = canvas(page).getByRole('status').filter({ hasText: 'No summary —' });
        await failed.first().waitFor({ state: 'visible', timeout: 170_000 });
        const line = await textOf(failed);
        if (!FAILURE_LINE.test(line)) throw new Error(`the failure line reads "${line}"`);
      },
    },
    {
      name: 'On that card the failure line stands alone: no backend notice, no "Summary pending…"',
      run: async ({ page }) => {
        // A Node card is a group named `<kind> <name>` (W-112); its text lines sit in it.
        const failedCard = canvas(page)
          .getByRole('group', { name: /^\S+ [^,]+$/ })
          .filter({ has: page.getByRole('status').filter({ hasText: 'No summary —' }) })
          .last();
        const name = (await failedCard.getAttribute('aria-label')) ?? '';
        const group = cardGroup(page, name.replace(/^\S+ /, ''));
        if ((await group.count()) !== 1) throw new Error(`no single card group for "${name}"`);
        const statuses = await group.getByRole('status').allTextContents();
        const others = statuses.map((text) => text.trim()).filter((text) => !FAILURE_LINE.test(text));
        const blocking = others.filter((text) => /Cloud is selected|local model is unavailable|Summary pending/.test(text));
        if (blocking.length > 0) throw new Error(`${name} also says: ${blocking.join(' | ')}`);
        if (!statuses.some((text) => FAILURE_LINE.test(text.trim()))) throw new Error(`${name} lost its failure line`);
      },
    },
  ],
};
