/**
 * W-165: a map opened while its canvas measures 0×0 — a minimised window, a
 * collapsed layout — must still open fitted once the canvas has its real size.
 *
 * React Flow stands in 500×500 for a container that measures 0
 * (`useResizeHandler`: `size.width || 500`), and the first fit used to fall
 * back to React Flow's size when the canvas's own observer had not reported:
 * it fitted the map to a 500×500 canvas that did not exist, marked the fit
 * done, and never fitted again when the real size arrived.
 *
 * Rendered for real (jsdom, a fake `window.driller`); `domEnv` decides what
 * `offsetWidth`/`offsetHeight` report, which is what React Flow measures.
 */
import './test/domEnv';
import { animatingElements, cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(() => elementSize.reset());
afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };

function props(): CodeMapProps {
  const noop = () => {};
  return {
    projectPath: FIXTURE_PROJECT_PATH,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode: 'codeMap',
    onRequestCodeMapMode: noop,
    graphServiceAvailable: true,
    dataVersion: 0,
    onMapState: noop,
    onDiffScopeSynced: noop,
    onOpenSettings: noop,
    onReindex: async () => true,
    onSwitchSection: noop,
  };
}

const viewportTransform = () => document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '';
const drawn = (id: string) => document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`) !== null;

async function frames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    });
  }
}

/** Opens the basic fixture, the canvas `width`×`height` until `then` gives it 1200×800; returns the settled first view. */
async function openAndSettle(width: number, height: number): Promise<string> {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
  }).install();
  elementSize.set(width, height);
  render(<CodeMap {...props()} />);
  act(() => resizeObservers.resizeAll(width, height));
  // Long enough for the canvas to mount, the map to arrive and a first fit to happen if it is going to.
  await frames(20);
  elementSize.set(1200, 800);
  act(() => resizeObservers.resizeAll(1200, 800));
  await waitFor(() => {
    act(() => resizeObservers.resizeAll(1200, 800));
    assert.ok(drawn(FIXTURE_NODES.handleRequest.id), 'the map is drawn');
  }, FIND);
  await frames(5);
  await waitFor(() => assert.equal(animatingElements().length, 0, 'the view is still moving'), FIND);
  return viewportTransform();
}

describe('W-165: opening a map before its canvas has a size', () => {
  it('opens on the same view as a map opened at full size', BUDGET, async () => {
    const atFullSize = await openAndSettle(1200, 800);
    cleanup();
    const fromZero = await openAndSettle(0, 0);
    assert.notEqual(atFullSize, '', 'a view was set');
    assert.equal(fromZero, atFullSize);
  });
});
