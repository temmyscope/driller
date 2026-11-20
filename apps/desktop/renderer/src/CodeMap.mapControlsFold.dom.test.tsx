/**
 * W-171: at the 640 × 480 minimum window, the canvas's floating control panel
 * (signal toggles, legend, view toggle and its notice) covered most of the map
 * and cut off the Path Trace call tree. On a small map the controls now fold
 * behind one "Map controls" button that opens them on demand; on a roomy map
 * they show as before.
 *
 * Rendered for real (jsdom, a fake `window.driller`); `domEnv` decides the
 * canvas's measured size.
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const drawn = (id: string) => document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`) !== null;

function resizeCanvas(width: number, height: number): void {
  elementSize.set(width, height);
  act(() => resizeObservers.resizeAll(width, height));
}

/** Opens the basic fixture on a `width` × `height` canvas and waits for the map. */
async function openMap(width: number, height: number): Promise<void> {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
  }).install();
  elementSize.set(width, height);
  render(<CodeMap {...props()} />);
  await waitFor(() => {
    act(() => resizeObservers.resizeAll(width, height));
    assert.ok(drawn(FIXTURE_NODES.handleRequest.id), 'the map is drawn');
  }, FIND);
}

const controls = () => screen.getByRole('group', { name: 'Map controls' });
const foldButton = () => within(controls()).queryByRole('button', { name: 'Map controls' });
const riskSignals = () => within(controls()).queryByRole('checkbox', { name: 'Risk signals' });

describe('W-171: the map controls on a small window', () => {
  it('at the minimum window the controls fold behind one button, which opens and closes them', BUDGET, async () => {
    await openMap(640, 300);

    const button = foldButton();
    assert.ok(button, 'a Map controls button');
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(riskSignals(), null, 'the toggles are folded away');

    fireEvent.click(button);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    const toggle = riskSignals();
    assert.ok(toggle, 'the toggles show once opened');
    assert.equal((toggle as HTMLInputElement).checked, true);
    fireEvent.click(toggle);
    assert.equal((riskSignals() as HTMLInputElement).checked, false, 'an opened toggle still works');

    fireEvent.click(button);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(riskSignals(), null, 'folded again');
  });

  it('a wide but short map folds them too', BUDGET, async () => {
    await openMap(1200, 300);
    assert.ok(foldButton(), 'a Map controls button');
    assert.equal(riskSignals(), null);
  });

  it('folded, the Revealed / Full map status line is still there to be announced', BUDGET, async () => {
    await openMap(640, 300);
    assert.equal(riskSignals(), null, 'folded');
    assert.ok(within(controls()).getByRole('status'), 'the status line stays mounted');
  });

  it('on a roomy map the controls show at once, with no button in the way', BUDGET, async () => {
    await openMap(1200, 800);
    assert.equal(foldButton(), null);
    assert.ok(riskSignals(), 'the toggles show');
  });

  it('widening the window unfolds the controls, and narrowing it folds them again', BUDGET, async () => {
    await openMap(640, 300);
    assert.equal(riskSignals(), null, 'folded at first');

    resizeCanvas(1200, 800);
    await waitFor(() => assert.ok(riskSignals(), 'shown once the map is roomy'), FIND);
    assert.equal(foldButton(), null);

    resizeCanvas(640, 300);
    await waitFor(() => assert.equal(riskSignals(), null, 'folded again'), FIND);
  });
});
