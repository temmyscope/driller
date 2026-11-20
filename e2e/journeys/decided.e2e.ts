/**
 * The founder's 2026-11-20 decisions, live, on the basic fixture plus one long module — backlog items **W-171**, **W-157**, **W-147** and **W-167**:
 *
 * 1. W-171: at the default 1100 × 720 window the map controls show at once,
 *    unfolded (they fold only on a canvas under 800 × 360; `owed` checks the
 *    minimum window).
 * 2. W-157: in Health Audit, the `pipeline/` card shows its worst 8 Nodes and
 *    a "+N more Nodes" button; pressing it lists every Node in the module,
 *    the first 8 unchanged, and "Show fewer" folds it back.
 * 3. W-147: `handleRequest -> repository` traces only the call routes
 *    between the two, the target marked; asked the wrong way round, it says
 *    the route runs the other way and traces that on request.
 * 4. W-167: two agents calling `trace_path` at once over HTTP, both with
 *    JSON-RPC id 1, each get their own tree (GHSA-jm63-cq47-j5jp: one shared
 *    transport once crossed such replies); after Close project the tools
 *    still answer, and the reply says the project is closed.
 *
 * With `E2E_SHOT_DIR` set, each step also saves a screenshot there.
 *
 * Accessible locators only.
 */
import path from 'node:path';

import type { Locator, Page } from 'playwright-core';

import { createLongModuleFixture, LONG_MODULE_DIR, LONG_MODULE_LENGTH } from '../fixtureProject';
import { realSleep } from '../harness';
import type { Journey } from '../journey';
import { MCP_SERVER_PORT } from '../harness';
import { closeProjectButton, landingStep, mapShowsStep, openProjectStep, switchMode, until } from './common';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOT_DIR;
  if (dir !== undefined && dir !== '') {
    await page.screenshot({ path: path.join(dir, `decided-${name}.png`) });
  }
}

const pipelineCard = (page: Page) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name: LONG_MODULE_DIR }) });

/** One agent's `trace_path` call over HTTP, as its first request (JSON-RPC id 1); the parsed tool result. */
async function agentTrace(projectPath: string, query: string): Promise<Record<string, unknown>> {
  const response = await fetch(`http://127.0.0.1:${MCP_SERVER_PORT}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'trace_path', arguments: { projectPath, query } } }),
  });
  const text = await response.text();
  const json = text.trimStart().startsWith('{') ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? '');
  const reply = JSON.parse(json) as { result?: { content: { text: string }[] } };
  if (reply.result === undefined) throw new Error(`no tool result for ${query}: ${text.slice(0, 300)}`);
  return JSON.parse(reply.result.content[0]!.text) as Record<string, unknown>;
}

async function rowNames(card: Locator): Promise<string[]> {
  return card.getByRole('button', { name: /^stage\d\d/ }).allTextContents();
}

export const decided: Journey = {
  id: 'decided',
  rows: ['W-171', 'W-157', 'W-147', 'W-167'],
  title: 'the 2026-11-20 decisions: map controls unfolded at the default window; a Health Audit card opens past its cap; a trace between two Nodes; agents after Close project',
  prepare: (env) => ({ projectPath: createLongModuleFixture(env.fixtureSource) }),
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'W-171: at the default window the map controls show unfolded',
      run: async ({ page }) => {
        await realSleep(500);
        const controls = page.getByRole('group', { name: 'Map controls' });
        await controls.getByRole('checkbox', { name: 'Risk signals' }).waitFor({ state: 'visible' });
        const folds = await controls.getByRole('button', { name: 'Map controls', exact: true }).count();
        await shot(page, 'default-window');
        if (folds !== 0) {
          const size = await page.evaluate(() => `${window.innerWidth}×${window.innerHeight}`);
          throw new Error(`the map controls offer to fold at the default window (${size})`);
        }
      },
    },
    {
      name: 'W-157: the pipeline card opens past its 8 rows, and folds back',
      run: async ({ page }) => {
        await switchMode(page, 'Health Audit');
        const card = pipelineCard(page);
        const more = card.getByRole('button', { name: /^\+\d+ more Nodes?$/ });
        await more.waitFor({ state: 'visible' });
        const worstEight = await rowNames(card);
        if (worstEight.length !== 8) throw new Error(`${worstEight.length} rows before expanding, expected 8`);
        await shot(page, 'health-folded');

        await more.click();
        await until(async () => (await rowNames(card)).length === LONG_MODULE_LENGTH, `the card did not list all ${LONG_MODULE_LENGTH} Nodes`);
        const all = await rowNames(card);
        if (all.slice(0, 8).join() !== worstEight.join()) throw new Error(`the first 8 rows changed: ${all.slice(0, 8).join(', ')}`);
        await shot(page, 'health-expanded');

        await card.getByRole('button', { name: 'Show fewer', exact: true }).click();
        await until(async () => (await rowNames(card)).length === 8, 'the card did not fold back to 8');
      },
    },
    {
      name: 'W-147: "handleRequest -> repository" traces only the routes between them; the wrong way round offers the right one',
      run: async ({ page }) => {
        await switchMode(page, 'Code Map');
        const search = page.getByRole('search', { name: 'Search a traced path' });
        const field = search.getByRole('textbox', { name: 'Path Trace query' });
        await field.fill('handleRequest -> repository');
        await search.getByRole('button', { name: 'Trace', exact: true }).click();
        const tree = page.getByRole('region', { name: 'Call tree' });
        await tree.getByText('Call routes from').waitFor({ state: 'visible' });
        const names = await tree.getByRole('button').allTextContents();
        if (names.some((name) => name.startsWith('cacheLookup'))) throw new Error(`cacheLookup is not on a route: ${names.join(' | ')}`);
        await tree.getByRole('button', { name: /^repository.*target/ }).waitFor({ state: 'visible' });
        await shot(page, 'trace-route');

        await field.fill('repository -> handleRequest');
        await search.getByRole('button', { name: 'Trace', exact: true }).click();
        await page.getByText(/No call route from repository to handleRequest in indexed code — but handleRequest reaches repository\./).waitFor({ state: 'visible' });
        await shot(page, 'trace-no-route');
        await page.getByRole('button', { name: 'Trace handleRequest -> repository', exact: true }).click();
        await tree.getByText('Call routes from').waitFor({ state: 'visible' });
        if ((await field.inputValue()) !== 'handleRequest -> repository') throw new Error(`the field reads ${await field.inputValue()}`);
      },
    },
    {
      name: 'W-167: two agents at once each get their own tree; after Close project the reply says the project is closed',
      run: async ({ page, projectPath }) => {
        const [a, b] = await Promise.all([agentTrace(projectPath, 'handleRequest'), agentTrace(projectPath, 'cacheLookup')]);
        const first = (result: Record<string, unknown>) => String((result.path as string[] | undefined)?.[0] ?? result.status);
        if (!first(a).endsWith('handleRequest') || !first(b).endsWith('cacheLookup')) {
          throw new Error(`replies crossed or failed: A starts at ${first(a)}, B at ${first(b)}`);
        }
        if ('projectClosed' in a) throw new Error('an open project was reported closed');

        await closeProjectButton(page).click();
        await until(async () => 'projectClosed' in (await agentTrace(projectPath, 'handleRequest')), 'no projectClosed notice after Close project');
        const closed = await agentTrace(projectPath, 'handleRequest');
        if (closed.status !== 'found') throw new Error(`the closed project's map stopped answering: ${String(closed.status)}`);
      },
    },
  ],
};
