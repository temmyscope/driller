/**
 * W-060: a refresh after a re-index clears what was computed against the
 * previous index — here a neighbour trace — and now says so, until the user
 * runs something again. A refresh that cleared nothing on screen says nothing.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;
const CLEARED = 'Re-indexed — the Path Trace was computed against the previous index, so it was cleared. Run it again.';

function props(dataVersion: number): CodeMapProps {
  const noop = () => {};
  return {
    projectPath: FIXTURE_PROJECT_PATH,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode: 'codeMap',
    onRequestCodeMapMode: noop,
    graphServiceAvailable: true,
    dataVersion,
    onMapState: noop,
    onDiffScopeSynced: noop,
    onOpenSettings: noop,
    onReindex: async () => true,
    onSwitchSection: noop,
  };
}

function mount() {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
  }).install();
  return render(<CodeMap {...props(0)} />);
}

const measure = () => resizeObservers.resizeAll(elementSize.width, elementSize.height);
async function showCallees(): Promise<void> {
  const pill = await waitFor(() => {
    measure();
    return screen.getByRole('button', { name: `2 calls — show the callees of ${N.handleRequest.name}` });
  }, FIND);
  fireEvent.click(pill);
}
const note = () => screen.queryByText(CLEARED, { exact: false });

describe('W-060: a refresh says what it cleared', () => {
  it('a trace on screen when the map refreshes: says it was cleared, until the user traces again', BUDGET, async () => {
    const view = mount();
    await showCallees();
    view.rerender(<CodeMap {...props(1)} />);
    await waitFor(() => assert.ok(note(), 'the note says why the trace vanished'), FIND);

    await showCallees();
    await waitFor(() => assert.equal(note(), null, 'gone once the user traces again'), FIND);
  });

  it('nothing on screen to clear: no note', BUDGET, async () => {
    const view = mount();
    await waitFor(() => {
      measure();
      assert.ok(document.querySelector('.react-flow__node[data-id]'), 'a map is drawn');
    }, FIND);
    view.rerender(<CodeMap {...props(1)} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    assert.equal(screen.queryByText(/computed against the previous index/), null);
  });
});
