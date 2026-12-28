/**
 * The backlog item **W-184**: class methods are Code Map Nodes, named by
 * the type they are defined in, run against the real app and the real
 * backend.
 *
 * On a scratch repo (path-trace-basic, plus `billing.ts`'s
 * `Ledger implements PriceSource` and `Catalog`, each with a `price` method
 * that `serviceB` calls, and `cart.go`'s struct `Cart` whose `Total`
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

/** Opens each card whose main button reads `name`, and returns the Node detail dialog names, closing each. */
async function detailNamesOfCards(page: Page, name: string): Promise<string[]> {
  const buttons = card(page, name);
  const count = await buttons.count();
  const names: string[] = [];
  for (let i = 0; i < count; i += 1) {
    await buttons.nth(i).click();
    const dialog = page.getByRole('dialog', { name: /^Node detail: / });
    await dialog.waitFor({ state: 'visible' });
    names.push((await dialog.getAttribute('aria-label')) ?? '');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
  return names;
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
        const buttons = card(page, 'price');
        for (let i = 0; i < (await buttons.count()); i += 1) {
          await buttons.nth(i).click();
          const dialog = page.getByRole('dialog', { name: 'Node detail: Ledger.price' });
          if ((await dialog.count()) === 0) {
            await page.keyboard.press('Escape');
            continue;
          }
          const row = dialog.getByRole('region', { name: 'Implements' });
          const text = await textOf(row);
          if (text !== 'ImplementsLedger implements PriceSource') throw new Error(`Implements row: "${text}"`);
          await row.getByRole('button', { name: 'Open interface PriceSource' }).click();
          await page.getByRole('dialog', { name: 'Type detail: PriceSource' }).waitFor({ state: 'visible' });
          await page.keyboard.press('Escape');
          return;
        }
        throw new Error('no card opened Node detail: Ledger.price');
      },
    },
    {
      name: 'Go: Path Trace "Cart.Total" finds the receiver method, and its detail says Cart implements Totaler',
      run: async ({ page }) => {
        await trace(page, 'Cart.Total');
        await callTree(page).getByRole('button', { name: /^Cart\.Total\b/ }).waitFor({ state: 'visible' });
        const names = await detailNamesOfCards(page, 'Total');
        if (!names.includes('Node detail: Cart.Total')) throw new Error(`Total cards: ${names.join(' | ')}`);
        const buttons = card(page, 'Total');
        for (let i = 0; i < (await buttons.count()); i += 1) {
          await buttons.nth(i).click();
          const dialog = page.getByRole('dialog', { name: 'Node detail: Cart.Total' });
          if ((await dialog.count()) === 0) {
            await page.keyboard.press('Escape');
            continue;
          }
          const text = await textOf(dialog.getByRole('region', { name: 'Implements' }));
          await page.keyboard.press('Escape');
          if (text !== 'ImplementsCart implements Totaler') throw new Error(`Implements row: "${text}"`);
          return;
        }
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
