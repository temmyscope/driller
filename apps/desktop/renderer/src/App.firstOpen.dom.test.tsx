/**
 * W-085: a project's first-ever open lands in Health Audit, any other in Code
 * Map. The renderer judged "first-ever" by the Recent Projects list, which
 * keeps ten: a project opened many times, but not among the last ten, was
 * greeted as new. main now remembers every project it has opened and says
 * so in the open result (`firstOpen`), and the renderer goes by that.
 *
 * Drives the real `App` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { ProjectOpenResult, RecentProject } from '@driller/ipc-contracts';

import { App } from './App';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { sectionedMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };

const payments: RecentProject = { path: '/work/payments', name: 'payments', lastOpenedAt: '2026-11-23T09:00:00.000Z' };
const recentTen: RecentProject[] = Array.from({ length: 10 }, (_, i) => ({
  path: `/work/p${i}`,
  name: `p${i}`,
  lastOpenedAt: '2026-11-22T09:00:00.000Z',
}));

async function openWith(result: ProjectOpenResult, recents: RecentProject[]): Promise<string> {
  createFakeDrillerApi({
    listRecentProjects: async () => recents,
    getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
    openFolder: async () => result,
    closeProject: async () => {},
    getActiveSection: async () => null,
    getProjectScope: async () => ({ includedPaths: [] }),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    getCodeMap: async () => sectionedMap(null),
  }).install();
  render(<App />);
  await screen.findByRole('heading', { name: 'Recent Projects' }, FIND);
  fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
  await screen.findByRole('button', { name: 'Close project' }, FIND);
  return waitFor(() => {
    const checked = within(screen.getByRole('radiogroup', { name: 'View mode' })).getByRole('radio', { checked: true });
    return checked.closest('label')?.textContent?.trim() ?? '';
  }, FIND);
}

describe('W-085: where an opened project lands', () => {
  it('a project main has opened before, though not among the ten recent, lands in Code Map', BUDGET, async () => {
    const mode = await openWith({ status: 'opened', project: payments, git: { isGitRepo: true }, firstOpen: false }, recentTen);
    assert.equal(mode, 'Code Map');
  });

  it('a project main has never opened lands in Health Audit', BUDGET, async () => {
    const mode = await openWith({ status: 'opened', project: payments, git: { isGitRepo: true }, firstOpen: true }, recentTen);
    assert.match(mode, /^Health Audit/);
  });
});
