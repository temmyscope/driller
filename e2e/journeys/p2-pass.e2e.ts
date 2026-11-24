/**
 * The 2026-11-18 P2 pass, in the real app on the basic fixture:
 * backlog items **W-058**, **W-062**, **W-021** and **W-022**.
 *
 * 1. W-058: a Node opened and closed again is marked on the map — "Last
 *    opened" on its card and in its accessible name — and W-021's legend
 *    explains the mark.
 * 2. W-062: Node detail names each measured signal in visible text.
 * 3. W-021: a traced route adds its own line to the legend.
 * 4. W-022: Health Audit says where each heat band begins.
 *
 * With `E2E_SHOT_DIR` set, each step also saves a screenshot there, for a
 * person to check the placement no assertion can judge.
 *
 * Accessible locators only.
 */
import path from 'node:path';

import type { Page } from 'playwright-core';

import { createFixtureProject } from '../fixtureProject';
import type { Journey } from '../journey';
import { card, cardGroup, landingStep, mapShowsStep, openProjectStep, switchMode, textOf, until } from './common';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOT_DIR;
  if (dir !== undefined && dir !== '') {
    await page.screenshot({ path: path.join(dir, `p2-pass-${name}.png`) });
  }
}

const legend = (page: Page) => page.getByRole('list', { name: 'Map highlights' });
const nodeDetail = (page: Page, name: string) => page.getByRole('dialog', { name: `Node detail: ${name}` });

export const p2_pass: Journey = {
  id: 'p2-pass',
  rows: ['W-058', 'W-062', 'W-021', 'W-022'],
  title: 'last-opened mark and legend, labelled signals in Node detail, Health Audit band legend',
  prepare: (env) => ({ projectPath: createFixtureProject(env.fixtureSource) }),
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'W-062: Node detail names each measured signal in visible text',
      run: async ({ page }) => {
        await card(page, 'handleRequest').first().click();
        const detail = nodeDetail(page, 'handleRequest');
        await detail.waitFor({ state: 'visible' });
        const overlay = detail.getByRole('region', { name: 'Risk Overlay' });
        const text = await textOf(overlay);
        if (!/(Complexity|Cognitive complexity|Hotspot|Blast radius|Test coverage gap|Changes with): /.test(text)) {
          throw new Error(`no signal named in visible text; the Risk Overlay reads: ${text}`);
        }
        await shot(page, 'node-detail');
      },
    },
    {
      name: 'W-058, W-021: once closed, the Node is marked "Last opened" and the legend explains it',
      run: async ({ page }) => {
        await nodeDetail(page, 'handleRequest').getByRole('button', { name: '[esc] close Node detail' }).click();
        await nodeDetail(page, 'handleRequest').waitFor({ state: 'hidden' });
        const marked = page.getByRole('application').getByRole('button', { name: /^\S+ handleRequest, last opened, / });
        await marked.first().waitFor({ state: 'visible' });
        // W-112: the "Last opened" line is in the card's group, beside its main button.
        await until(async () => (await textOf(cardGroup(page, 'handleRequest').first())).includes('Last opened'), 'the card shows no "Last opened" text');
        await until(
          async () => (await textOf(legend(page))).includes('Last opened: clicking one of its edges opens the other end'),
          `the legend reads: ${await textOf(legend(page))}`,
        );
        await shot(page, 'last-opened');
      },
    },
    {
      name: 'W-021: a traced route adds its line to the legend',
      run: async ({ page }) => {
        const search = page.getByRole('search', { name: 'Search a traced path' });
        await search.getByRole('textbox', { name: 'Path Trace query' }).fill('handleRequest');
        await search.getByRole('button', { name: 'Trace', exact: true }).click();
        await until(
          async () => (await textOf(legend(page))).includes('Traced: on the Path Trace route, or a neighbour shown'),
          'the legend has no "Traced" line',
        );
        await shot(page, 'traced');
      },
    },
    {
      name: 'W-022: Health Audit says where each heat band begins',
      run: async ({ page }) => {
        await switchMode(page, 'Health Audit');
        await page
          .getByText('Heat counts the signals on a module’s worst Node: hot 6+, warm 3–5, cool 1–2, healthy 0.', { exact: false })
          .waitFor({ state: 'visible' });
        await shot(page, 'health-audit');
      },
    },
  ],
};
