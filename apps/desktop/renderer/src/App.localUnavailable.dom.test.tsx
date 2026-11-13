/**
 * W-034: with Local selected and the local model failed, nothing will ever
 * summarize a pending Node — the Graph Service never falls back to Cloud on
 * its own. That used to read "Summary pending…" forever whenever a cloud key
 * happened to be saved, because the "no backend" notice required there be no
 * key at all. It is the *selected* backend that matters: Local selected and
 * unusable says so, key or no key.
 *
 * Drives the real `App` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { CloudBackend, RecentProject } from '@driller/ipc-contracts';

import { App } from './App';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { sectionedMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const PROJECT = '/work/local-unavailable';
const recent: RecentProject = { path: PROJECT, name: 'local-unavailable', lastOpenedAt: '2026-11-13T09:00:00.000Z' };
const UNAVAILABLE = '⚠ The local model is unavailable — check Settings.';
const PENDING = 'Summary pending…';

function appWith(activeBackend: CloudBackend, hasCloudKey: boolean): FakeDrillerApi {
  const fake = createFakeDrillerApi({
    listRecentProjects: async () => [recent],
    getBackendConfig: async () => ({ activeBackend, hasCloudKey, isLinuxInsecureBackend: false }),
    openFolder: async () => ({ status: 'opened', project: recent, git: { isGitRepo: true } }),
    closeProject: async () => {},
    getActiveSection: async () => null,
    getProjectScope: async () => ({ includedPaths: [] }),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    getCodeMap: async () => sectionedMap(null),
  });
  fake.install();
  render(<App />);
  return fake;
}

async function openWithLocalModelFailed(fake: FakeDrillerApi): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
  await screen.findByRole('button', { name: 'Close project' }, FIND);
  act(() =>
    fake.emit.onGraphServiceStatus({ state: 'indexed', path: PROJECT, at: '2026-11-13T10:00:00.000Z', nodes: 4, edges: 3, elapsedMs: 1_000 }),
  );
  await waitFor(() => {
    resizeObservers.resizeAll(elementSize.width, elementSize.height);
    assert.ok(document.querySelectorAll('.react-flow__node[data-id]').length > 0, 'a map is drawn');
  }, FIND);
  act(() =>
    fake.emit.onModelStatus({
      type: 'graphService:modelStatus',
      state: 'error',
      at: '2026-11-13T10:00:01.000Z',
      message: 'Checksum mismatch (test).',
    }),
  );
}

const cardSummaries = () =>
  [...document.querySelectorAll('.react-flow__node .code-map__node-summary')].map((element) => element.textContent?.trim());

describe('W-034: Local selected and its model failed', () => {
  it('with a cloud key saved, a pending Node says the local model is unavailable — not "pending" forever', BUDGET, async () => {
    const fake = appWith('local', true);
    await openWithLocalModelFailed(fake);
    await waitFor(() => assert.ok(cardSummaries().length > 0 && cardSummaries().every((text) => text === UNAVAILABLE), JSON.stringify(cardSummaries())), FIND);
  });

  it('with no key either, it says the same', BUDGET, async () => {
    const fake = appWith('local', false);
    await openWithLocalModelFailed(fake);
    await waitFor(() => assert.ok(cardSummaries().length > 0 && cardSummaries().every((text) => text === UNAVAILABLE), JSON.stringify(cardSummaries())), FIND);
  });

  it('with Cloud selected and a key, summaries are still on their way: pending, no notice', BUDGET, async () => {
    const fake = appWith('cloud', true);
    await openWithLocalModelFailed(fake);
    await waitFor(() => assert.ok(cardSummaries().length > 0 && cardSummaries().every((text) => text === PENDING), JSON.stringify(cardSummaries())), FIND);
  });
});
