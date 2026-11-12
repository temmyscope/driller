/**
 * W-004: the session is not `live` until the map on screen reflects the index
 * it claims to.
 *
 * `refreshCodeMap` deliberately keeps the previous index's data drawn while
 * its own fetch is in flight (P0-3, so the viewport, history and focused Node
 * survive a re-index). But availability flipped to `live` the moment `indexed`
 * arrived — so for the length of that fetch, measured at ~3.7 s on the e2e
 * fixture, the app dropped the "the map shows the last completed index" notice
 * and re-enabled every Graph-Service-backed action while still drawing the
 * generation before, against a map the service itself would refuse to answer
 * about (`MAP_REFRESHING_RESULT`). The service side was generation-checked on
 * 2026-10-25; this is the renderer's half.
 *
 * Driven by holding the refetch's reply open, which is the whole window.
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { CodeMapResult, GraphServiceStatusMessage, RecentProject } from '@driller/ipc-contracts';

import { App } from './App';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { sectionedMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const PROJECT = '/work/reindexed-repo';
const REFRESHING = 'Re-indexing — the map shows the last completed index until it finishes.';

const recent: RecentProject = { path: PROJECT, name: 'reindexed-repo', lastOpenedAt: '2026-11-10T09:00:00.000Z' };

let tick = 0;
const at = () => new Date(Date.UTC(2026, 10, 10, 10, 0, (tick += 1))).toISOString();
const indexing = (): GraphServiceStatusMessage => ({ state: 'indexing', path: PROJECT, at: at() });
const indexed = (): GraphServiceStatusMessage => ({
  state: 'indexed',
  path: PROJECT,
  at: at(),
  nodes: 4,
  edges: 3,
  elapsedMs: 1_000,
});

/** A `getCodeMap` whose Nth reply onwards can be held open by the test. */
function heldAfterFirst(): { fake: FakeDrillerApi; release: () => void; held: () => boolean } {
  let resolveHeld: ((result: CodeMapResult) => void) | null = null;
  const fake = createFakeDrillerApi({
    listRecentProjects: async () => [recent],
    getBackendConfig: async () => ({ activeBackend: 'local', hasCloudKey: false, isLinuxInsecureBackend: false }),
    openFolder: async () => ({ status: 'opened', project: recent, git: { isGitRepo: true } }),
    closeProject: async () => {},
    getActiveSection: async () => null,
    getProjectScope: async () => ({ includedPaths: [] }),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    getCodeMap: async () => {
      if (resolveHeld === null && fake.calls.getCodeMap.length > 1) {
        return new Promise<CodeMapResult>((resolve) => {
          resolveHeld = resolve;
        });
      }
      return sectionedMap(null);
    },
  });
  fake.install();
  return {
    fake,
    held: () => resolveHeld !== null,
    release: () => {
      const resolve = resolveHeld;
      resolveHeld = null;
      resolve?.(sectionedMap(null));
    },
  };
}

const drawnCount = () => document.querySelectorAll('.react-flow__node[data-id]').length;

function sessionNoticeText(): string {
  const region = document.querySelector<HTMLElement>('.session-notice[role="status"]');
  assert.ok(region, 'the session notice region is mounted');
  return region.textContent ?? '';
}

async function openAndIndex(fake: FakeDrillerApi): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
  await screen.findByRole('button', { name: 'Close project' }, FIND);
  act(() => fake.emit.onGraphServiceStatus(indexed()));
  await waitFor(() => {
    resizeObservers.resizeAll(elementSize.width, elementSize.height);
    assert.ok(drawnCount() > 0, 'a map is drawn');
  }, FIND);
}

describe('W-004: the session stays refreshing until the refetched map lands', () => {
  it('keeps saying the map is the last completed index for as long as that is true', BUDGET, async () => {
    const { fake, release, held } = heldAfterFirst();
    render(<App />);
    await openAndIndex(fake);
    await waitFor(() => assert.ok(!sessionNoticeText().includes(REFRESHING), sessionNoticeText()), FIND);

    // A re-index runs and completes. Its refetch is now in flight.
    act(() => fake.emit.onGraphServiceStatus(indexing()));
    await waitFor(() => assert.ok(sessionNoticeText().includes(REFRESHING)), FIND);
    act(() => fake.emit.onGraphServiceStatus(indexed()));
    await waitFor(() => assert.ok(held(), 'the refetch is in flight'), FIND);

    // The window this closes: `indexed` has arrived, so the old code called
    // the session live, while the canvas still draws the previous generation.
    assert.ok(drawnCount() > 0, 'the previous index stays drawn, as P0-3 intends');
    assert.ok(
      sessionNoticeText().includes(REFRESHING),
      `the notice must stay while the map lags, got ${JSON.stringify(sessionNoticeText())}`,
    );

    await act(async () => {
      release();
    });
    await waitFor(() => assert.ok(!sessionNoticeText().includes(REFRESHING), sessionNoticeText()), FIND);
  });

  it('says nothing of the sort on a first load, which has no earlier index on screen', BUDGET, async () => {
    const { fake } = heldAfterFirst();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
    await screen.findByRole('button', { name: 'Close project' }, FIND);
    act(() => fake.emit.onGraphServiceStatus(indexed()));

    // The first reply is not held, so this only asserts the copy never claims
    // a previous index while none has been drawn.
    await waitFor(() => {
      resizeObservers.resizeAll(elementSize.width, elementSize.height);
      assert.ok(drawnCount() > 0, 'a map is drawn');
    }, FIND);
    assert.ok(!sessionNoticeText().includes(REFRESHING), sessionNoticeText());
  });
});
