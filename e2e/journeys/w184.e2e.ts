/**
 * The backlog item **W-184**: class methods are Code Map Nodes, named by
 * the type they are defined in, run against the real app and the real
 * backend.
 *
 * On a scratch repo (path-trace-basic, plus `billing.ts`'s
 * `Ledger implements PriceSource` and `Catalog`, each with a `price` method,
 * `serviceB` calling `Ledger.price` through a typed variable, and `cart.go`'s struct `Cart` whose `Total`
 * satisfies `Totaler`): Path Trace finds a method by `Type.method` and its
 * call tree and chooser name it so; its map card keeps the bare name; Node
 * detail names it by its type and says what that type implements; and an
 * agent's `lookup_node` and `trace_path` carry the same `displayName`.
 */
import type { Page } from 'playwright-core';

import { createMethodsFixture } from '../fixtureProject';
import type { Journey } from '../journey';
import { card, landingStep, mapShowsStep, openProjectStep, textOf, until } from './common';
import { callTool } from './skill.e2e';

const state = { projectPath: '' };

const search = (page: Page) => page.getByRole('search', { name: 'Search a traced path' });

async function trace(page: Page, query: string): Promise<void> {
  await search(page).getByRole('textbox', { name: 'Path Trace query' }).fill(query);
  await search(page).getByRole('button', { name: 'Trace', exact: true }).click();
}

const callTree = (page: Page) => page.getByRole('region', { name: 'Call tree' });

/** Closes Path Trace's panel and fits the map: a trace zooms onto its route, leaving other cards off-screen or under the panel. */
async function dismissAndFit(page: Page): Promise<void> {
  const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true });
  if ((await dismiss.count()) === 1) await dismiss.click();
  await page.getByRole('application').getByRole('button', { name: 'Fit View', exact: true }).click();
}

const nodeDetails = (page: Page) => page.getByRole('dialog', { name: /^Node detail: / });

/**
 * Clicks a card and returns the name of the one Node detail it opened, once that name holds
 * across two reads: a dialog can show before it names its Node, and the last one can linger.
 */
async function openCard(page: Page, button: ReturnType<typeof card>): Promise<string> {
  await until(async () => (await nodeDetails(page).count()) === 0, 'a Node detail is still open');
  await button.click();
  let last: string | null = null;
  let name = '';
  await until(async () => {
    if ((await nodeDetails(page).count()) !== 1) return false;
    const now = await nodeDetails(page).getAttribute('aria-label');
    const settled = now !== null && now === last;
    last = now;
    name = now ?? '';
    return settled;
  }, 'no single Node detail opened');
  return name;
}

async function closeNodeDetail(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await until(async () => (await nodeDetails(page).count()) === 0, 'the Node detail did not close');
}

/** Opens each card whose main button reads `name`, and returns the Node detail dialog names, closing each. */
async function detailNamesOfCards(page: Page, name: string): Promise<string[]> {
  const buttons = card(page, name);
  const names: string[] = [];
  for (let i = 0; i < (await buttons.count()); i += 1) {
    names.push(await openCard(page, buttons.nth(i)));
    await closeNodeDetail(page);
  }
  return names;
}

/** Opens the cards named `cardName` in turn until one opens the Node detail `detailName`, and returns that dialog, still open. */
async function openDetailOfCard(page: Page, cardName: string, detailName: string) {
  const buttons = card(page, cardName);
  for (let i = 0; i < (await buttons.count()); i += 1) {
    if ((await openCard(page, buttons.nth(i))) === detailName) return page.getByRole('dialog', { name: detailName });
    await closeNodeDetail(page);
  }
  throw new Error(`no "${cardName}" card opened ${detailName}`);
}

type AgentNode = { id: string; name: string; displayName?: string; memberOf?: { name: string; implements?: string[] } };

export const w184: Journey = {
  id: 'w184',
  rows: ['W-184'],
  title: 'a method is a Node named Type.method in Path Trace, Node detail and the agent tools; its card keeps the bare name',
  prepare: (env) => {
    state.projectPath = createMethodsFixture(env.fixtureSource);
    return { projectPath: state.projectPath };
  },
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'Path Trace "handleRequest -> Ledger.price": the route ends at the method, named by its class',
      run: async ({ page }) => {
        await trace(page, 'handleRequest -> Ledger.price');
        await callTree(page).getByRole('button', { name: /^Ledger\.price\b/ }).waitFor({ state: 'visible' });
      },
    },
    {
      name: 'Path Trace "price": the chooser offers Catalog.price and Ledger.price',
      run: async ({ page }) => {
        await trace(page, 'price');
        const chooser = page.getByRole('region', { name: 'Multiple matches — pick one' });
        await chooser.waitFor({ state: 'visible' });
        const names = await chooser.getByRole('button').allTextContents();
        const offers = (name: string) => names.some((text) => text.startsWith(name));
        if (!offers('Ledger.price') || !offers('Catalog.price')) throw new Error(`chooser: ${names.join(', ')}`);
        // Close the chooser and fit the map, so neither price card sits under it or off-screen.
        await dismissAndFit(page);
        await chooser.waitFor({ state: 'hidden' });
      },
    },
    {
      name: 'The two price cards read "price"; their Node details read Catalog.price and Ledger.price',
      run: async ({ page }) => {
        await card(page, 'price').first().waitFor({ state: 'visible' });
        const names = (await detailNamesOfCards(page, 'price')).sort();
        if (names.join(' | ') !== 'Node detail: Catalog.price | Node detail: Ledger.price') throw new Error(`details: ${names.join(' | ')}`);
      },
    },
    {
      name: "Ledger.price's Node detail says Ledger implements PriceSource, and opens the interface",
      run: async ({ page }) => {
        const dialog = await openDetailOfCard(page, 'price', 'Node detail: Ledger.price');
        const row = dialog.getByRole('region', { name: 'Implements' });
        const text = await textOf(row);
        if (text !== 'ImplementsLedger implements PriceSource') throw new Error(`Implements row: "${text}"`);
        await row.getByRole('button', { name: 'Open interface PriceSource' }).click();
        const typeDetail = page.getByRole('dialog', { name: 'Type detail: PriceSource' });
        await typeDetail.waitFor({ state: 'visible' });
        // Escape steps back to Ledger.price's Node detail; a second one closes it.
        await page.keyboard.press('Escape');
        await typeDetail.waitFor({ state: 'hidden' });
        await closeNodeDetail(page);
      },
    },
    {
      name: 'Go: Path Trace "Cart.Total" finds the receiver method, and its detail says Cart implements Totaler',
      run: async ({ page }) => {
        await trace(page, 'Cart.Total');
        await callTree(page).getByRole('button', { name: /^Cart\.Total\b/ }).waitFor({ state: 'visible' });
        await dismissAndFit(page);
        const names = await detailNamesOfCards(page, 'Total');
        if (!names.includes('Node detail: Cart.Total')) throw new Error(`Total cards: ${names.join(' | ')}`);
        const dialog = await openDetailOfCard(page, 'Total', 'Node detail: Cart.Total');
        const text = await textOf(dialog.getByRole('region', { name: 'Implements' }));
        await closeNodeDetail(page);
        if (text !== 'ImplementsCart implements Totaler') throw new Error(`Implements row: "${text}"`);
      },
    },
    {
      name: 'Agent: trace_path "price" names both candidates by class; lookup_node Ledger.price carries displayName and memberOf',
      run: async () => {
        const ambiguous = await callTool('trace_path', { projectPath: state.projectPath, query: 'price' });
        if (ambiguous.status !== 'ambiguous') throw new Error(`trace_path: ${JSON.stringify(ambiguous).slice(0, 300)}`);
        const candidates = ambiguous.candidates as AgentNode[];
        const shown = candidates.map((candidate) => candidate.displayName).sort();
        if (shown.join(',') !== 'Catalog.price,Ledger.price') throw new Error(`candidates: ${JSON.stringify(candidates)}`);
        const ledger = candidates.find((candidate) => candidate.displayName === 'Ledger.price')!;
        const lookup = await callTool('lookup_node', { nodeId: ledger.id });
        const node = lookup.node as AgentNode | undefined;
        if (
          lookup.status !== 'ok' ||
          node?.name !== 'price' ||
          node.displayName !== 'Ledger.price' ||
          node.memberOf?.name !== 'Ledger' ||
          !(node.memberOf.implements ?? []).some((id) => id.endsWith('PriceSource'))
        ) {
          throw new Error(`lookup_node: ${JSON.stringify(lookup).slice(0, 500)}`);
        }
      },
    },
    {
      name: 'Agent: trace_path from "handleRequest" to "Ledger.price" is found',
      run: async () => {
        await until(async () => {
          const found = await callTool('trace_path', { projectPath: state.projectPath, query: 'handleRequest', to: 'Ledger.price' });
          return found.status === 'found';
        }, 'trace_path handleRequest -> Ledger.price never found');
      },
    },
  ],
};
