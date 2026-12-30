/**
 * The backlog item **W-185** (enterprise backlog item 6, founder decision
 * 2026-12-29): vendored code is kept off the Code Map, except the functions
 * project code calls directly, which stay as third-party cards with nothing
 * below them. Run against the real app and the real backend.
 *
 * On a scratch repo (path-trace-basic, plus `third_party/md/` whose `parse`
 * calls `lex`, an uncalled `extern/tok/tokenize`, and a minified bundle
 * `public/js/chart.min.js`, with `serviceA` calling `parse`): the map has a
 * `parse` card reading "Third-party implementation" and no card for `lex`,
 * `tokenize` or the bundle's functions; `serviceA`'s Node detail lists
 * `parse` under "Calls into third-party code" and goes to its card;
 * `parse`'s Node detail offers no summary; Path Trace stops at `parse`; and
 * an agent's `lookup_node` and `trace_path` say the same.
 */
import type { Page } from 'playwright-core';

import { createVendorFixture } from '../fixtureProject';
import type { Journey } from '../journey';
import { card, cardGroup, cardNames, landingStep, mapShowsStep, openProjectStep, until } from './common';
import { callTool } from './skill.e2e';

const state = { projectPath: '' };

const nodeDetails = (page: Page) => page.getByRole('dialog', { name: /^Node detail: / });

/** Opens the Node detail of the one card named `name`, waiting until it is the only dialog and names that Node. */
async function openDetail(page: Page, name: string) {
  await until(async () => (await nodeDetails(page).count()) === 0, 'a Node detail is still open');
  await card(page, name).click();
  const dialog = page.getByRole('dialog', { name: `Node detail: ${name}` });
  await dialog.waitFor({ state: 'visible' });
  return dialog;
}

async function closeNodeDetail(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await until(async () => (await nodeDetails(page).count()) === 0, 'the Node detail did not close');
}

const search = (page: Page) => page.getByRole('search', { name: 'Search a traced path' });

type AgentNode = {
  id: string;
  name: string;
  summaryStatus?: string;
  thirdParty?: boolean;
  thirdPartyCalls?: { id: string; name: string; file: string }[];
  riskSignals?: unknown[];
};

export const w185: Journey = {
  id: 'w185',
  rows: ['W-185'],
  title: 'vendored code is off the map except the functions project code calls, kept as third-party cards with nothing below them',
  prepare: (env) => {
    state.projectPath = createVendorFixture(env.fixtureSource);
    return { projectPath: state.projectPath };
  },
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'The map has a parse card reading "Third-party implementation", and no card for lex, tokenize or the minified bundle',
      run: async ({ page }) => {
        await card(page, 'parse').waitFor({ state: 'visible' });
        await cardGroup(page, 'parse').getByText('Third-party implementation', { exact: true }).waitFor({ state: 'visible' });
        const names = await cardNames(page);
        const vendorBelow = names.filter((name) => /^\S+ (lex|tokenize|drawChart|drawAxis),/.test(name));
        if (vendorBelow.length > 0) throw new Error(`vendored cards on the map: ${vendorBelow.join(', ')} (all: ${names.join(', ')})`);
      },
    },
    {
      name: 'serviceA\'s Node detail lists parse under "Calls into third-party code (1)", and goes to its card',
      run: async ({ page }) => {
        const dialog = await openDetail(page, 'serviceA');
        const section = dialog.getByRole('region', { name: 'Calls into third-party code (1)' });
        const goTo = section.getByRole('button', { name: 'Go to parse (third party, third_party/md/parse.ts)' });
        await goTo.click();
        await until(async () => (await nodeDetails(page).count()) === 0, 'Node detail did not close to show the map');
        await card(page, 'parse').waitFor({ state: 'visible' });
      },
    },
    {
      name: "parse's Node detail says it is not summarized, and offers no summary to generate",
      run: async ({ page }) => {
        const dialog = await openDetail(page, 'parse');
        await dialog.getByText(/^Third-party implementation — not summarized\./).waitFor({ state: 'visible' });
        const actions = await dialog.getByRole('button', { name: /Generate summary|Regenerate/ }).count();
        await closeNodeDetail(page);
        if (actions > 0) throw new Error('a third-party Node offers a summary action');
      },
    },
    {
      name: 'Path Trace from serviceA reaches parse and stops there: lex is not in the call tree',
      run: async ({ page }) => {
        await search(page).getByRole('textbox', { name: 'Path Trace query' }).fill('serviceA');
        await search(page).getByRole('button', { name: 'Trace', exact: true }).click();
        const tree = page.getByRole('region', { name: 'Call tree' });
        await tree.getByRole('button', { name: /^parse\b/ }).waitFor({ state: 'visible' });
        const names = await tree.getByRole('button').allTextContents();
        if (names.some((name) => name.startsWith('lex'))) throw new Error(`the trace went below parse: ${names.join(' | ')}`);
      },
    },
    {
      name: 'Agent: lookup_node says serviceA calls parse, and parse is third party with no summary or signals',
      run: async () => {
        const entry = await callTool('trace_path', { projectPath: state.projectPath, query: 'serviceA' });
        if (entry.status !== 'found') throw new Error(`trace_path serviceA: ${JSON.stringify(entry).slice(0, 300)}`);
        const path = entry.path as string[];
        const serviceAId = path[0]!;
        const lookup = await callTool('lookup_node', { nodeId: serviceAId });
        const caller = lookup.node as AgentNode | undefined;
        const calls = caller?.thirdPartyCalls ?? [];
        if (calls.length !== 1 || calls[0]!.name !== 'parse' || calls[0]!.file !== 'third_party/md/parse.ts') {
          throw new Error(`serviceA's thirdPartyCalls: ${JSON.stringify(lookup).slice(0, 500)}`);
        }
        const parse = (await callTool('lookup_node', { nodeId: calls[0]!.id })).node as AgentNode | undefined;
        if (parse?.thirdParty !== true || parse.summaryStatus !== 'third-party' || (parse.riskSignals ?? []).length !== 0) {
          throw new Error(`parse: ${JSON.stringify(parse).slice(0, 500)}`);
        }
        if (path.some((id) => id.endsWith('lex'))) throw new Error(`trace_path went below parse: ${path.join(', ')}`);
      },
    },
    {
      name: 'Agent: trace_path from parse is parse alone, and lex is not a Node',
      run: async () => {
        const trace = await callTool('trace_path', { projectPath: state.projectPath, query: 'parse' });
        if (trace.status !== 'found' || (trace.path as string[]).length !== 1) {
          throw new Error(`trace_path parse: ${JSON.stringify(trace).slice(0, 300)}`);
        }
        const lex = await callTool('trace_path', { projectPath: state.projectPath, query: 'lex' });
        if (lex.status !== 'no-path-found') throw new Error(`trace_path lex: ${JSON.stringify(lex).slice(0, 300)}`);
      },
    },
  ],
};
