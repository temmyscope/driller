/**
 * The backlog item **W-186**: what a Node uses from packages, read from its
 * own file's imports because the backend records nothing for them. Run
 * against the real app and the real backend.
 *
 * On a scratch repo (path-trace-basic, where `serviceA` uses `zod`, an
 * aliased `node:fs/promises` export and a file under `vendor/`, and
 * `serviceB` calls `legacy`, whose file has a syntax error): `serviceA`'s
 * Node detail lists the three under "Uses from packages (3)" and says where
 * the list comes from; `legacy`'s says the list is not known; `repository`,
 * which uses none, has no such section; none of it is a card; and an agent's
 * `lookup_node` says the same while `trace_path` never names a package.
 */
import type { Page } from 'playwright-core';

import { createPackagesFixture } from '../fixtureProject';
import type { Journey } from '../journey';
import { card, cardNames, landingStep, mapShowsStep, openProjectStep, until } from './common';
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

type AgentNode = { packageUses?: { name: string; imported: string; from: string }[]; packageUsesUnread?: string };

/** The Node an agent gets for the function named `name`, found through `trace_path`, and the ids that trace visits. */
async function lookUp(name: string): Promise<{ node: AgentNode; path: string[] }> {
  const trace = await callTool('trace_path', { projectPath: state.projectPath, query: name });
  if (trace.status !== 'found') throw new Error(`trace_path ${name}: ${JSON.stringify(trace).slice(0, 300)}`);
  const path = trace.path as string[];
  const lookup = await callTool('lookup_node', { nodeId: path[0]! });
  if (lookup.node === undefined) throw new Error(`lookup_node ${name}: ${JSON.stringify(lookup).slice(0, 300)}`);
  return { node: lookup.node as AgentNode, path };
}

const SERVICE_A_ROWS = ['readFile as rf · node:fs/promises', 'parse · vendor/md/parse', 'z · zod'];

export const w186: Journey = {
  id: 'w186',
  rows: ['W-186'],
  title: "a Node's detail lists what its lines use from packages, read from its file's imports, and says so when the file can't be read",
  prepare: (env) => {
    state.projectPath = createPackagesFixture(env.fixtureSource);
    return { projectPath: state.projectPath };
  },
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: "No package or vendor/ function is a card: only the project's own functions are",
      run: async ({ page }) => {
        await card(page, 'serviceA').waitFor({ state: 'visible' });
        const names = await cardNames(page);
        const outside = names.filter((name) => /^\S+ (z|rf|readFile|parse|zod),/.test(name));
        if (outside.length > 0) throw new Error(`cards for code outside the project: ${outside.join(', ')} (all: ${names.join(', ')})`);
      },
    },
    {
      name: 'serviceA\'s Node detail lists its three names under "Uses from packages (3)", said to be read from the file\'s imports',
      run: async ({ page }) => {
        const dialog = await openDetail(page, 'serviceA');
        const section = dialog.getByRole('region', { name: 'Uses from packages (3)' });
        await section.getByText("Read from this file's imports, not from the index.", { exact: true }).waitFor({ state: 'visible' });
        const rows = await section.getByRole('listitem').allTextContents();
        await closeNodeDetail(page);
        if (JSON.stringify(rows) !== JSON.stringify(SERVICE_A_ROWS)) throw new Error(`rows: ${rows.join(' | ')}`);
      },
    },
    {
      name: "legacy's Node detail says its packages are not known, because its file has a syntax error",
      run: async ({ page }) => {
        const dialog = await openDetail(page, 'legacy');
        await dialog
          .getByRole('region', { name: 'Uses from packages' })
          .getByText("Not known: this file has a syntax error, so its imports couldn't be read.", { exact: true })
          .waitFor({ state: 'visible' });
        await closeNodeDetail(page);
      },
    },
    {
      name: "repository's Node detail, which uses no package, has no such section",
      run: async ({ page }) => {
        const dialog = await openDetail(page, 'repository');
        await dialog.getByRole('region', { name: 'Location' }).waitFor({ state: 'visible' });
        const sections = await dialog.getByRole('region', { name: /^Uses from packages/ }).count();
        await closeNodeDetail(page);
        if (sections > 0) throw new Error('repository has a package section');
      },
    },
    {
      name: 'Agent: lookup_node gives the same list and the same reason, and trace_path never names a package',
      run: async () => {
        const serviceA = await lookUp('serviceA');
        const expected = [
          { name: 'rf', imported: 'readFile', from: 'node:fs/promises' },
          { name: 'parse', imported: 'parse', from: 'vendor/md/parse' },
          { name: 'z', imported: 'z', from: 'zod' },
        ];
        if (JSON.stringify(serviceA.node.packageUses) !== JSON.stringify(expected)) {
          throw new Error(`serviceA's packageUses: ${JSON.stringify(serviceA.node.packageUses)}`);
        }
        if (serviceA.path.some((id) => /zod|vendor|node:fs/.test(id))) throw new Error(`the trace left the project: ${serviceA.path.join(', ')}`);
        const legacy = await lookUp('legacy');
        if (legacy.node.packageUses !== undefined || legacy.node.packageUsesUnread !== 'syntax-error') {
          throw new Error(`legacy: ${JSON.stringify(legacy.node).slice(0, 500)}`);
        }
      },
    },
  ],
};
