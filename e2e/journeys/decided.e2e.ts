/**
 * The founder's 2026-11-20 decisions, live, on the basic fixture plus one long module — backlog items **W-171** and **W-157**:
 *
 * 1. W-171: at the default 1100 × 720 window the map controls show at once,
 *    unfolded (they fold only on a canvas under 800 × 360; `owed` checks the
 *    minimum window).
 * 2. W-157: in Health Audit, the `pipeline/` card shows its worst 8 Nodes and
 *    a "+N more Nodes" button; pressing it lists every Node in the module,
 *    the first 8 unchanged, and "Show fewer" folds it back.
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
import { landingStep, mapShowsStep, openProjectStep, switchMode, until } from './common';

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SHOT_DIR;
  if (dir !== undefined && dir !== '') {
    await page.screenshot({ path: path.join(dir, `decided-${name}.png`) });
  }
}

const pipelineCard = (page: Page) =>
  page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name: LONG_MODULE_DIR }) });

async function rowNames(card: Locator): Promise<string[]> {
  return card.getByRole('button', { name: /^stage\d\d/ }).allTextContents();
}

export const decided: Journey = {
  id: 'decided',
  rows: ['W-171', 'W-157'],
  title: 'the 2026-11-20 decisions: map controls unfolded at the default window; a Health Audit card opens past its cap',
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
  ],
};
