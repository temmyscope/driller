/**
 * Live checks for the 2026-11-23 backlog work that a fixture can reach —
 * backlog items **W-079**, **W-149** and **W-151**:
 *
 * 1. W-079: the canvas is hidden from the moment it enters the DOM until its
 *    first fit, so React Flow's default view never paints first. Watched with
 *    a MutationObserver installed before the project opens.
 * 2. W-149: PR Review gives the diff's size for one review under the change
 *    count (the scratch diff changes one Node in one file).
 * 3. W-151: Settings' usage log is off until switched on; a stretch in PR
 *    Review Mode of 10 s or more is recorded as a review; a relaunch while it
 *    is on is recorded as an open — and it says so in Settings.
 *
 * Accessible locators only.
 */
import type { Page } from 'playwright-core';

import { createScratchDiffFixture, SCRATCH_BASE_REF } from '../fixtureProject';
import { realSleep } from '../harness';
import type { Journey } from '../journey';
import { canvas, computeDiffScope, landingStep, mapShowsStep, openProjectStep, recentProjectButton, switchMode, textOf, until } from './common';

const settingsDialog = (page: Page) => page.getByRole('dialog', { name: 'Settings' });

/** Opens Settings and its usage log section; returns the section's text once it has loaded. */
async function usageLogText(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsDialog(page).waitFor({ state: 'visible' });
  await settingsDialog(page).getByText('Usage log (this computer only)', { exact: true }).click();
  const checkbox = settingsDialog(page).getByRole('checkbox', { name: 'Keep a usage log on this computer' });
  await checkbox.waitFor({ state: 'visible' });
  return textOf(settingsDialog(page));
}

async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await settingsDialog(page).waitFor({ state: 'hidden' });
}

export const nov23: Journey = {
  id: 'nov23',
  rows: ['W-079', 'W-149', 'W-151'],
  title: 'canvas hidden from mount; PR size line; the usage log records a review and an open',
  prepare: (env) => ({ projectPath: createScratchDiffFixture(env.fixtureSource) }),
  steps: [
    landingStep,
    {
      name: 'W-079: watch the canvas as it enters the DOM',
      run: async ({ page }) => {
        await page.evaluate(() => {
          const record = { atMount: undefined as string | undefined };
          (window as unknown as { __w079: typeof record }).__w079 = record;
          // The canvas is the page's one `application` (React Flow's root, which
          // also carries the visibility style), found by role as `canvas()` does.
          const findCanvas = (): HTMLElement | null => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
            for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
              if ((node as Element).getAttribute('role') === 'application') return node as HTMLElement;
            }
            return null;
          };
          new MutationObserver((_records, observer) => {
            const canvas = findCanvas();
            if (canvas !== null) {
              record.atMount = canvas.style.visibility;
              observer.disconnect();
            }
          }).observe(document.body, { childList: true, subtree: true });
        });
      },
    },
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'W-079: the canvas was hidden as it mounted, and shows once fitted',
      run: async ({ page }) => {
        const atMount = await page.evaluate(() => (window as unknown as { __w079: { atMount?: string } }).__w079.atMount);
        if (atMount !== 'hidden') throw new Error(`the canvas mounted with visibility "${atMount}", not hidden`);
        const now = await canvas(page).evaluate((element) => (element as HTMLElement).style.visibility);
        if (now !== '') throw new Error(`after the first fit the canvas is still "${now}"`);
      },
    },
    {
      name: 'W-151: the usage log is off by default; switch it on',
      run: async ({ page }) => {
        const text = await usageLogText(page);
        const checkbox = settingsDialog(page).getByRole('checkbox', { name: 'Keep a usage log on this computer' });
        if (await checkbox.isChecked()) throw new Error('the usage log was on before anyone switched it on');
        if (!text.includes('Nothing is sent anywhere.')) throw new Error(`no "nothing is sent" line: ${text}`);
        await checkbox.check();
        await until(() => checkbox.isChecked(), 'the switch did not stay on');
        await closeSettings(page);
      },
    },
    {
      name: 'W-149: PR Review gives the diff’s size for one review',
      run: async ({ page }) => {
        await switchMode(page, 'PR Review');
        await computeDiffScope(page, SCRATCH_BASE_REF);
        await page.getByText('Size: 1 changed Node in 1 file — a size one review can cover.', { exact: true }).waitFor({ state: 'visible' });
      },
    },
    {
      name: 'W-151: eleven seconds in PR Review, then back to Code Map, is one review',
      run: async ({ page }) => {
        await realSleep(11_000);
        await switchMode(page, 'Code Map');
        await until(async () => (await usageLogText(page).then(async (text) => {
          await closeSettings(page);
          return text;
        })).includes('1 review in the last 30 days; the median took under a minute.'), 'the review was not recorded');
      },
    },
    {
      name: 'W-151: quit and relaunch with the log on',
      limitMs: 120_000,
      run: (ctx) => ctx.relaunch(),
    },
    {
      name: 'W-151: the relaunch is recorded as an open',
      run: async ({ page, projectName }) => {
        await recentProjectButton(page, projectName).waitFor({ state: 'visible' });
        const text = await usageLogText(page);
        if (!text.includes('Opened 1 time in the last 7 days, 1 in the last 30.')) throw new Error(`opens not as expected: ${text}`);
        await closeSettings(page);
      },
    },
  ],
};
