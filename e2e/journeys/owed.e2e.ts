/**
 * Live checks that were owed and never run, on the basic fixture — backlog items **W-158**, **W-161**, **W-156** and **W-171**:
 *
 * 1. W-158: in the Full map no two Node cards overlap. Every card grew a
 *    pill row (source is always available) against a fixed 110 px row
 *    pitch, and fix-7 had to press a pill with the keyboard because the row
 *    below covered it.
 * 2. W-161 (P2-4): a well-connected Node shows both neighbour pills; its
 *    callers' trace lists the caller; a row goes to that Node and the origin
 *    button comes back; a Path Trace search replaces the neighbour trace.
 * 3. W-156: at the 640 × 480 minimum window, the Path Trace search (top
 *    left) and the history toolbar (top right) do not overlap.
 * 4. W-171: at that window the map controls fold behind one button and
 *    leave the call tree clear; opened, their toggles show.
 *
 * With `E2E_SHOT_DIR` set, each step also saves a screenshot there.
 *
 * Accessible locators only.
 */
import path from 'node:path';

import type { Locator, Page } from 'playwright-core';

import { createFixtureProject } from '../fixtureProject';
import { realSleep } from '../harness';
import type { Journey } from '../journey';
import { canvas, cardGroup, landingStep, mapShowsStep, openProjectStep, textOf, until } from './common';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOT_DIR;
  if (dir !== undefined && dir !== '') {
    await page.screenshot({ path: path.join(dir, `owed-${name}.png`) });
  }
}

interface Box {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(locator: Locator, name: string): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`${name} has no box (not rendered)`);
  return { name, ...box };
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Every pair of `boxes` that overlaps, named. */
function overlapping(boxes: readonly Box[]): string[] {
  const found: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (overlaps(boxes[i]!, boxes[j]!)) found.push(`${boxes[i]!.name} ↔ ${boxes[j]!.name}`);
    }
  }
  return found;
}

const neighbourPanel = (page: Page, direction: 'Callers' | 'Callees', origin: string) =>
  page.getByRole('region', { name: new RegExp(`^${direction} of ${origin}`) });

export const owed: Journey = {
  id: 'owed',
  rows: ['W-158', 'W-161', 'W-156', 'W-171'],
  title: 'owed live checks: Full cards never overlap; neighbour pills round trip; toolbars clear and map controls fold at the minimum window',
  prepare: (env) => ({ projectPath: createFixtureProject(env.fixtureSource) }),
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'W-158: in the Full map, no two Node cards overlap',
      run: async ({ page }) => {
        await realSleep(500);
        const cards = await canvas(page).getByRole('button', { name: /, open Node detail$/ }).all();
        if (cards.length < 2) throw new Error(`only ${cards.length} card(s) drawn`);
        const boxes: Box[] = [];
        for (const c of cards) boxes.push(await boxOf(c, (await c.getAttribute('aria-label')) ?? '?'));
        await shot(page, 'full-map');
        const pairs = overlapping(boxes);
        if (pairs.length > 0) throw new Error(`overlapping cards: ${pairs.join('; ')}`);
      },
    },
    {
      name: 'W-161: serviceA shows both pills; its callers list handleRequest; a row goes there, the origin button comes back',
      run: async ({ page }) => {
        const serviceA = cardGroup(page, 'serviceA').first();
        const callersPill = serviceA.getByRole('button', { name: /^\d+ called by — show the callers? of serviceA$/ });
        const calleesPill = serviceA.getByRole('button', { name: /^\d+ calls? — show the callees? of serviceA$/ });
        await callersPill.waitFor({ state: 'visible' });
        await calleesPill.waitFor({ state: 'visible' });
        await callersPill.press('Enter');
        const panel = neighbourPanel(page, 'Callers', 'serviceA');
        await panel.waitFor({ state: 'visible' });
        await until(async () => (await textOf(panel)).includes('handleRequest'), 'the callers of serviceA do not list handleRequest');
        await shot(page, 'callers');
        // A row goes to that Node, and the origin button comes back; the
        // last-opened mark (W-058) shows where the map went each time.
        const lastOpened = (name: string) => canvas(page).getByRole('button', { name: new RegExp(`^\\S+ ${name}, last opened, `) });
        await panel.getByRole('button', { name: /handleRequest/ }).first().click();
        await lastOpened('handleRequest').first().waitFor({ state: 'visible' });
        await panel.getByRole('button', { name: 'Go to serviceA', exact: true }).click();
        await lastOpened('serviceA').first().waitFor({ state: 'visible' });
        await until(async () => (await textOf(panel)).includes('handleRequest'), 'the callers panel went away on the way back');
      },
    },
    {
      name: 'W-161: a Path Trace search replaces the neighbour trace',
      run: async ({ page }) => {
        const search = page.getByRole('search', { name: 'Search a traced path' });
        await search.getByRole('textbox', { name: 'Path Trace query' }).fill('handleRequest');
        await search.getByRole('button', { name: 'Trace', exact: true }).click();
        await page.getByRole('region', { name: 'Call tree' }).waitFor({ state: 'visible' });
        await neighbourPanel(page, 'Callers', 'serviceA').waitFor({ state: 'hidden' });
        await shot(page, 'trace-replaces');
      },
    },
    {
      name: 'W-156: at the 640 × 480 minimum window, the Path Trace search and the history toolbar do not overlap',
      run: async ({ page }) => {
        await page.evaluate(() => window.resizeTo(400, 300));
        await until(async () => (await page.evaluate(() => window.outerWidth)) <= 700, 'the window did not shrink');
        await realSleep(500);
        const search = await boxOf(page.getByRole('search', { name: 'Search a traced path' }), 'Path Trace search');
        const history = await boxOf(page.getByRole('toolbar', { name: 'Map traversal history' }), 'history toolbar');
        await shot(page, 'minimum-window');
        if (overlaps(search, history)) {
          throw new Error(`overlap at ${await page.evaluate(() => `${window.innerWidth}×${window.innerHeight}`)}: search ${JSON.stringify(search)}, history ${JSON.stringify(history)}`);
        }
      },
    },
    {
      name: 'W-171: at the minimum window the map controls fold, clear of the call tree, and open on demand',
      run: async ({ page }) => {
        const controls = page.getByRole('group', { name: 'Map controls' });
        const fold = controls.getByRole('button', { name: 'Map controls', exact: true });
        await fold.waitFor({ state: 'visible' });
        if ((await fold.getAttribute('aria-expanded')) !== 'false') throw new Error('the map controls did not start folded');
        const folded = await boxOf(controls, 'folded map controls');
        const callTree = await boxOf(page.getByRole('region', { name: 'Call tree' }), 'call tree');
        await shot(page, 'controls-folded');
        if (overlaps(folded, callTree)) {
          throw new Error(`folded controls overlap the call tree: ${JSON.stringify(folded)} vs ${JSON.stringify(callTree)}`);
        }
        await fold.click();
        await controls.getByRole('checkbox', { name: 'Risk signals' }).waitFor({ state: 'visible' });
        await shot(page, 'controls-open');
        // Opened, every control is usable: nothing (the call tree, a toolbar) sits on top of it.
        const covered: string[] = [];
        const openedControls = [
          ...(await controls.getByRole('checkbox').all()),
          ...(await controls.getByRole('button').all()),
          ...(await controls.getByRole('radio').all()),
        ];
        for (const control of openedControls) {
          await control.scrollIntoViewIfNeeded();
          const onTop = await control.evaluate((element) => {
            const box = element.getBoundingClientRect();
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return hit !== null && (hit === element || element.contains(hit) || hit.contains(element) || hit === element.closest('label'));
          });
          if (!onTop) covered.push((await control.getAttribute('aria-label')) ?? ((await control.textContent()) || (await control.evaluate((e) => e.closest('label')?.textContent ?? e.outerHTML.slice(0, 60)))));
        }
        if (covered.length > 0) throw new Error(`opened map controls covered by something else: ${covered.join('; ')}`);
        const opened = await boxOf(controls, 'opened map controls');
        const history = await boxOf(page.getByRole('toolbar', { name: 'Map traversal history' }), 'history toolbar');
        if (overlaps(opened, callTree) || overlaps(opened, history)) {
          throw new Error(`opened controls overlap the call tree or the history toolbar: ${JSON.stringify(opened)}`);
        }
        await fold.click();
        await controls.getByRole('checkbox', { name: 'Risk signals' }).waitFor({ state: 'detached' });
      },
    },
  ],
};
