/**
 * W-179: every card on the map cost a keyboard user two Tab stops. Found in
 * the 2026-11-27 VoiceOver pass (W-152): Tab first landed on a stop VoiceOver
 * could only call "application" or "group", and only the next one read the
 * card's name. That first stop was React Flow's own wrapper around each card,
 * focusable by default and named by nothing; every card type already has its
 * own focusable control with a name. On driller's own 1,479-Node map it
 * doubled the Tabs.
 *
 * A keyboard user tabbing across the map now lands only on stops that say
 * what they are: each card's own controls, and the call edges.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { setCanvasForCards, shownCards, waitForShown } from './test/canvasShown';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';
import { TIME_SCALE } from './test/timeScale';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * TIME_SCALE };
const FIND = { timeout: 1_500 * TIME_SCALE };

function mount(): void {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
  }).install();
  const noop = () => {};
  const props: CodeMapProps = {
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
  render(<CodeMap {...props} />);
}

/** What a screen reader can call a stop by itself: its label, or a button's own text. A group takes no name from what is inside it. */
function ownName(element: HTMLElement): string {
  const label = element.getAttribute('aria-label')?.trim() ?? '';
  if (label !== '') return label;
  return element.tagName === 'BUTTON' ? (element.textContent ?? '').trim() : '';
}

describe('W-179: tabbing across the map', () => {
  it('lands only on stops that say what they are — never on a nameless frame around a card', BUDGET, async () => {
    setCanvasForCards(1600, 900);
    mount();
    const first = await waitForShown(() => {
      const card = shownCards().find((shown) => shown.getAttribute('data-id') === FIXTURE_NODES.handleRequest.id);
      assert.ok(card, 'the handleRequest card is shown');
      assert.ok(shownCards().length >= 3, 'at least three cards are shown');
      const found = card.querySelector<HTMLElement>('button[aria-label$="open Node detail"]');
      assert.ok(found);
      assert.notEqual(found.closest<HTMLElement>('.react-flow')?.style.visibility, 'hidden', 'the canvas has had its first fit');
      return found;
    }, FIND.timeout);
    // The cards and the call edges, not the panels floating over them.
    const layer = first.closest<HTMLElement>('.react-flow__viewport');
    assert.ok(layer);

    const user = userEvent.setup();
    (document.activeElement as HTMLElement | null)?.blur();
    const stops: HTMLElement[] = [];
    for (let i = 0; i < 80; i += 1) {
      await user.tab();
      const active = document.activeElement as HTMLElement | null;
      if (active !== null && layer.contains(active)) stops.push(active);
    }

    assert.ok(stops.length >= 3, `tabbed through ${stops.length} stops on the map`);
    const nameless = stops.filter((stop) => ownName(stop) === '').map((stop) => stop.outerHTML.slice(0, 120));
    assert.deepEqual(nameless, [], 'every stop has a name of its own');
    const cardsReached = stops.filter((stop) => stop.getAttribute('aria-label')?.endsWith('open Node detail'));
    assert.ok(cardsReached.length >= 2, `reached ${cardsReached.length} cards by name`);
  });
});
