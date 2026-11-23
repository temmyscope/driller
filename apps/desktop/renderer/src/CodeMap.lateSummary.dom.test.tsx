/**
 * W-010: a summary finishing while the map is being fetched is not lost.
 *
 * The Graph Service can build a `getCodeMap` reply, then persist a summary and
 * post its progress patch, before that reply reaches the renderer. The patch
 * lands first; the reply, which still says "pending", lands after it. Before
 * this fix the reply replaced the patched Node (a refresh) or the patch was
 * dropped because no map was drawn yet (a first load), and the card read
 * "Summary pending…" until something refetched — for a Node whose summary was
 * already written.
 *
 * Asserted on what the engineer reads: the summary line on the card.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, render, waitFor } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { SECTION_NODES, sectionedMap, type CodeMapOk } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const PROJECT = '/work/late-summary';
const SUMMARY = 'Validates an incoming order before it is saved.';
const PENDING = 'Summary pending…';

/** A reply built while every Node was still pending. */
function pendingMap(): CodeMapOk {
  const map = sectionedMap(null);
  return { ...map, nodes: map.nodes.map((node) => ({ ...node, summaryStatus: 'pending' as const, summary: undefined })) };
}

function props(overrides: Partial<CodeMapProps> = {}): CodeMapProps {
  const noop = () => {};
  return {
    projectPath: PROJECT,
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
    ...overrides,
  };
}

/** A fake whose `getCodeMap` replies only when the test lets it. */
function fakeWithHeldReplies(): { fake: FakeDrillerApi; release: (reply: CodeMapOk) => Promise<void>; asked: () => number } {
  const waiting: Array<(reply: CodeMapOk) => void> = [];
  const fake = createFakeDrillerApi({
    getCodeMap: () => new Promise<CodeMapOk>((resolve) => waiting.push(resolve)),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => ({ status: 'none' as const }),
  });
  fake.install();
  return {
    fake,
    release: async (reply) => {
      const next = waiting.shift();
      assert.ok(next, 'a fetch is waiting for its reply');
      await act(async () => next(reply));
    },
    asked: () => waiting.length,
  };
}

function summaryOn(nodeId: string): string | undefined {
  act(() => resizeObservers.resizeAll(elementSize.width, elementSize.height));
  const card = document.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`);
  return card?.querySelector('.code-map__node-summary')?.textContent?.trim();
}

function summaryFinished(fake: FakeDrillerApi, nodeId: string): void {
  act(() =>
    fake.emit.onSummaryProgress({
      type: 'graphService:summaryProgress',
      path: PROJECT,
      updated: [{ id: nodeId, summary: SUMMARY }],
    }),
  );
}

const VALIDATE = SECTION_NODES.validate.id;

describe('W-010: a summary written while the map is in flight survives the reply', () => {
  it('a refresh whose reply was built before the summary keeps the summary on the card', BUDGET, async () => {
    const held = fakeWithHeldReplies();
    const view = render(<CodeMap {...props()} />);
    await waitFor(() => assert.equal(held.asked(), 1), FIND);
    await held.release(pendingMap());
    await waitFor(() => assert.equal(summaryOn(VALIDATE), PENDING), FIND);

    // A re-index finishes; the map refreshes. Its reply is built now…
    view.rerender(<CodeMap {...props({ dataVersion: 1 })} />);
    await waitFor(() => assert.equal(held.asked(), 1), FIND);
    // …then `validate`'s summary is written and patched onto the card…
    summaryFinished(held.fake, VALIDATE);
    await waitFor(() => assert.equal(summaryOn(VALIDATE), SUMMARY), FIND);
    // …and then the reply arrives, still saying pending.
    await held.release(pendingMap());

    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    assert.equal(summaryOn(VALIDATE), SUMMARY, 'the written summary stays on the card');
    assert.equal(summaryOn(SECTION_NODES.render.id), PENDING, 'a Node with no summary yet is still pending');
  });

  it('a first load that is still in flight when a summary is written shows that summary', BUDGET, async () => {
    const held = fakeWithHeldReplies();
    render(<CodeMap {...props()} />);
    await waitFor(() => assert.equal(held.asked(), 1), FIND);
    summaryFinished(held.fake, VALIDATE);
    await held.release(pendingMap());

    await waitFor(() => assert.equal(summaryOn(VALIDATE), SUMMARY), FIND);
    assert.equal(summaryOn(SECTION_NODES.render.id), PENDING);
  });

  it('a reply that already carries a summary is not overwritten by an earlier patch', BUDGET, async () => {
    const held = fakeWithHeldReplies();
    render(<CodeMap {...props()} />);
    await waitFor(() => assert.equal(held.asked(), 1), FIND);
    summaryFinished(held.fake, VALIDATE);
    const map = pendingMap();
    const regenerated = 'Rejects an order with no lines.';
    await held.release({
      ...map,
      nodes: map.nodes.map((node) => (node.id === VALIDATE ? { ...node, summaryStatus: 'ready' as const, summary: regenerated } : node)),
    });

    await waitFor(() => assert.equal(summaryOn(VALIDATE), regenerated), FIND);
  });
});
