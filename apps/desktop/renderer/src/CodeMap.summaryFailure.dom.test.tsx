/**
 * W-039: a Node whose summary could not be generated says so, on the card and
 * in Node Detail, instead of reading "Summary pending…" like a Node still in
 * the queue. Node Detail's Generate summary is the way to try again.
 *
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { SECTION_NODES, sectionedMap, type CodeMapOk } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const PROJECT = '/work/summary-failure';
const VALIDATE = SECTION_NODES.validate.id;
const REASON = 'The model returned no usable text.';

function pendingMap(failure?: string): CodeMapOk {
  const map = sectionedMap(null);
  return {
    ...map,
    nodes: map.nodes.map((node) => ({
      ...node,
      summaryStatus: 'pending' as const,
      summary: undefined,
      ...(failure !== undefined && node.id === VALIDATE ? { summaryFailure: failure } : {}),
    })),
  };
}

function mount(map: CodeMapOk, overrides: Partial<CodeMapProps> = {}): FakeDrillerApi {
  const fake = createFakeDrillerApi({
    getCodeMap: async () => structuredClone(map),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => ({ status: 'none' as const }),
  });
  fake.install();
  const noop = () => {};
  render(
    <CodeMap
      projectPath={PROJECT}
      noSummaryBackendAvailable={false}
      cloudSelectedNoKey={false}
      mode="codeMap"
      onRequestCodeMapMode={noop}
      graphServiceAvailable
      dataVersion={0}
      onMapState={noop}
      onDiffScopeSynced={noop}
      onOpenSettings={noop}
      onReindex={async () => true}
      onSwitchSection={noop}
      {...overrides}
    />,
  );
  return fake;
}

function cardOf(nodeId: string): HTMLElement | null {
  act(() => resizeObservers.resizeAll(elementSize.width, elementSize.height));
  return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`);
}

const summaryLine = (nodeId: string) => cardOf(nodeId)?.querySelector('.code-map__node-summary')?.textContent?.trim();

describe('W-039: a summary that could not be generated', () => {
  it('a failure reported during the session replaces "pending" on the card, with the reason', BUDGET, async () => {
    const fake = mount(pendingMap());
    await waitFor(() => assert.equal(summaryLine(VALIDATE), 'Summary pending…'), FIND);

    act(() =>
      fake.emit.onSummaryProgress({ type: 'graphService:summaryProgress', path: PROJECT, updated: [{ id: VALIDATE, failure: REASON }] }),
    );

    await waitFor(() => assert.equal(summaryLine(VALIDATE), `⚠ No summary — ${REASON}`), FIND);
    assert.equal(summaryLine(SECTION_NODES.render.id), 'Summary pending…', 'a Node still queued still says pending');
  });

  it('a failure recorded before this fetch shows too, and Node Detail offers to try again', BUDGET, async () => {
    mount(pendingMap(REASON));
    await waitFor(() => assert.equal(summaryLine(VALIDATE), `⚠ No summary — ${REASON}`), FIND);

    fireEvent.click(cardOf(VALIDATE)!.querySelector<HTMLElement>('.code-map__node-open')!);
    const detail = await screen.findByRole('dialog', {}, FIND);
    assert.equal(within(detail).queryByText('Summary pending…'), null);
    assert.ok(within(detail).getByText(`No summary — ${REASON}`, { exact: false }));
    assert.ok(within(detail).getByRole('button', { name: 'Generate summary' }), 'the way to try again');
  });

  it('a summary arriving later replaces the failure', BUDGET, async () => {
    const fake = mount(pendingMap(REASON));
    await waitFor(() => assert.equal(summaryLine(VALIDATE), `⚠ No summary — ${REASON}`), FIND);
    act(() =>
      fake.emit.onSummaryProgress({
        type: 'graphService:summaryProgress',
        path: PROJECT,
        updated: [{ id: VALIDATE, summary: 'Checks an order before it is saved.' }],
      }),
    );
    await waitFor(() => assert.equal(summaryLine(VALIDATE), 'Checks an order before it is saved.'), FIND);
  });

  it('with no usable backend, the backend notice still comes first — it is the cause to fix', BUDGET, async () => {
    mount(pendingMap(REASON), { noSummaryBackendAvailable: true });
    await waitFor(() => assert.equal(summaryLine(VALIDATE), '⚠ The local model is unavailable — check Settings.'), FIND);
  });
});
