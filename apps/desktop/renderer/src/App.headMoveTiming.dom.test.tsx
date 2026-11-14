/**
 * W-059: after a HEAD-triggered re-index the notice said "re-indexed; compute
 * the diff again" the moment `indexed` arrived — about 3.7 s before the
 * refetched map lands and a diff can answer. Since W-004 Compute is disabled
 * in that window, so the notice told the user to press a button they could
 * not press. It now keeps saying "re-indexing … when it finishes" until the
 * map has caught up, then the founder's wording, unchanged.
 *
 * Driven by holding the refetch's reply open, which is the whole window.
 * `domEnv` must stay the first import (see its header).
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
const PROJECT = '/work/head-moved';
const recent: RecentProject = { path: PROJECT, name: 'head-moved', lastOpenedAt: '2026-11-14T09:00:00.000Z' };
const headMoved = { indexedHead: 'aaaaaaa1111111', currentHead: 'bbbbbbb2222222' };
const REINDEXING = 'Checkout moved aaaaaaa → bbbbbbb — re-indexing; compute the diff again when it finishes.';
const REINDEXED = 'Checkout moved aaaaaaa → bbbbbbb — re-indexed; compute the diff again.';

let tick = 0;
const at = () => new Date(Date.UTC(2026, 10, 14, 10, 0, (tick += 1))).toISOString();

/** A `getCodeMap` whose second reply onwards is held open by the test. */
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

const status = (message: GraphServiceStatusMessage) => message;

describe('W-059: the head-move notice says "re-indexed" only once the map has caught up', () => {
  it('keeps saying re-indexing while the refetched map is in flight, then says re-indexed', BUDGET, async () => {
    const { fake, release, held } = heldAfterFirst();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open a folder' }, FIND));
    await screen.findByRole('button', { name: 'Close project' }, FIND);
    act(() => fake.emit.onGraphServiceStatus(status({ state: 'indexed', path: PROJECT, at: at(), nodes: 4, edges: 3, elapsedMs: 1_000 })));
    await waitFor(() => {
      resizeObservers.resizeAll(elementSize.width, elementSize.height);
      assert.ok(document.querySelectorAll('.react-flow__node[data-id]').length > 0, 'a map is drawn');
    }, FIND);

    // The checkout moves; main re-indexes and tags its statuses.
    act(() => fake.emit.onGraphServiceStatus(status({ state: 'indexing', path: PROJECT, at: at(), headMoved })));
    await screen.findByText(REINDEXING, { exact: false }, FIND);
    act(() => fake.emit.onGraphServiceStatus(status({ state: 'indexed', path: PROJECT, at: at(), nodes: 4, edges: 3, elapsedMs: 1_000, headMoved })));
    await waitFor(() => assert.ok(held(), 'the refetch is in flight'), FIND);

    // The window W-059 is about: indexed, but the map on screen is still the previous index's.
    assert.ok(screen.queryByText(REINDEXING, { exact: false }), 'still "re-indexing" while Compute cannot answer');
    assert.equal(screen.queryByText(REINDEXED, { exact: false }), null);

    await act(async () => {
      release();
    });
    await screen.findByText(REINDEXED, { exact: false }, FIND);
  });
});
