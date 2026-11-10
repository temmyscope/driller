/**
 * W-003 and W-005: generation that finishes after the Code Map was fetched
 * reaches the already-rendered map — a judgment, and a staleness verdict.
 *
 * The scenario is a project's first-ever open, which is exactly where this
 * mattered: driller lands in Health Audit, judgment generation is still
 * running behind the grid, and before this fix nothing in the renderer
 * subscribed to `llmJudgmentProgress` — so every Node whose judgment was not
 * finished at fetch time stayed uncounted for the rest of the session, and
 * the heatmap under-reported on the one surface a first open shows.
 *
 * Asserted on what a user reads: the cluster card's own heat sentence, which
 * names the signal count on its worst Node.
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { CodeMapNode, RiskSignal } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import type { CodeMapOk } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };

const PROJECT = '/fixture/judgment-progress';
const FILE = 'apps/desktop/renderer/src/CodeMap.tsx';
const NODE_ID = `${FILE}::resolveZoomToRevealNode`;
const JUDGMENT = 'Halves the zoom in a loop whose termination rests on one guard.';

const LOCATION = { file: FILE, startLine: 992, endLine: 1040 };
const DETERMINISTIC: RiskSignal[] = [
  { family: 'deterministic', type: 'complexity', value: 11, severity: 'moderate', location: LOCATION },
  { family: 'deterministic', type: 'hotspot', value: 34, severity: 'severe', location: LOCATION },
];

function judgedNode(): CodeMapNode {
  return {
    id: NODE_ID,
    name: 'resolveZoomToRevealNode',
    file: FILE,
    startLine: LOCATION.startLine,
    endLine: LOCATION.endLine,
    kind: 'Function',
    summaryStatus: 'ready',
    summary: 'Picks the zoom that reveals a Node without clustering it.',
    riskSignals: DETERMINISTIC,
  } as CodeMapNode;
}

function mapWithOneJudgeableNode(): CodeMapOk {
  return structuredClone({
    status: 'ok',
    nodes: [judgedNode()],
    edges: [],
    hiddenByScope: 0,
    appliedScope: [],
    foldedTypes: [],
    foldedModules: [],
    section: null,
    sections: [],
  }) as CodeMapOk;
}

function healthAuditFake(): FakeDrillerApi {
  const fake = createFakeDrillerApi({
    getCodeMap: async () => mapWithOneJudgeableNode(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => ({ status: 'none' as const }),
  });
  fake.install();
  return fake;
}

function props(overrides: Partial<CodeMapProps> = {}): CodeMapProps {
  const noop = () => {};
  return {
    projectPath: PROJECT,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode: 'healthAudit',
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

/** The signal count the cluster card says sits on its worst Node. */
async function signalsOnWorstNode(): Promise<number> {
  const heat = await waitFor(() => {
    const match = screen.getByText(/signals? on its worst Node/);
    return match.textContent ?? '';
  }, FIND);
  const count = /(\d+) signals? on its worst Node/.exec(heat)?.[1];
  assert.ok(count !== undefined, `the heat sentence names a count, got ${JSON.stringify(heat)}`);
  return Number(count);
}

describe('W-003: a judgment finishing after the fetch reaches the Health Audit grid', () => {
  it('raises the heat count for the Node it judged, without refetching the map', BUDGET, async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props()} />);

    await waitFor(async () => assert.equal(await signalsOnWorstNode(), 2), FIND);
    const fetchesBefore = fake.calls.getCodeMap.length;

    fake.emit.onLlmJudgmentProgress({
      type: 'graphService:llmJudgmentProgress',
      path: PROJECT,
      updated: [{ id: NODE_ID, judgment: JUDGMENT }],
    });

    await waitFor(async () => assert.equal(await signalsOnWorstNode(), 3), FIND);
    assert.equal(fake.calls.getCodeMap.length, fetchesBefore, 'patched in place, never refetched');
  });

  it('ignores a batch for another project, so a stale one cannot inflate this map', BUDGET, async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props()} />);
    await waitFor(async () => assert.equal(await signalsOnWorstNode(), 2), FIND);

    fake.emit.onLlmJudgmentProgress({
      type: 'graphService:llmJudgmentProgress',
      path: '/fixture/some-other-project',
      updated: [{ id: NODE_ID, judgment: JUDGMENT }],
    });

    assert.equal(await signalsOnWorstNode(), 2);
  });

  it('ignores a batch naming a Node this map does not hold', BUDGET, async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props()} />);
    await waitFor(async () => assert.equal(await signalsOnWorstNode(), 2), FIND);

    fake.emit.onLlmJudgmentProgress({
      type: 'graphService:llmJudgmentProgress',
      path: PROJECT,
      updated: [{ id: `${FILE}::aNodeTheFetchNeverReturned`, judgment: JUDGMENT }],
    });

    assert.equal(await signalsOnWorstNode(), 2);
  });

  it('subscribes exactly once for the open project', BUDGET, async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props()} />);
    await waitFor(async () => assert.equal(await signalsOnWorstNode(), 2), FIND);
    assert.equal(fake.subscriberCount('onLlmJudgmentProgress'), 1);
  });
});

/**
 * W-005: a staleness verdict reached after the fetch reaches the drawn card.
 *
 * `detectStaleness` runs fire-and-forget after every real fetch and used to
 * write its verdict into the Node record and tell nobody. `lookup_node`
 * derives live from those records, so after a re-index the agent surface
 * reported `stale: true` while the human's card showed no Staleness Indicator
 * until the map was fetched again — the agent and the human disagreeing about
 * the same Node, which is what FR15 exists to prevent.
 */
describe('W-005: a staleness verdict reached after the fetch reaches the drawn card', () => {
  /**
   * Opens the one Node's detail panel, where the staleness line is written
   * out. React Flow hides a card until it is measured, so the canvas and its
   * cards are sized first (the same `measure()` every other DOM test here
   * does).
   */
  async function openDetail(): Promise<void> {
    const card = await waitFor(() => {
      resizeObservers.resizeAll(elementSize.width, elementSize.height);
      const drawn = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(NODE_ID)}"]`);
      assert.ok(drawn, 'the Node is drawn as a card');
      return drawn;
    }, FIND);
    fireEvent.click(card);
    await waitFor(() => screen.getByRole('dialog'), FIND);
  }

  it('turns "Not stale." into the staleness indicator, without refetching the map', async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props({ mode: 'codeMap' })} />);
    await openDetail();
    await waitFor(() => assert.ok(screen.getByText('Not stale.')), FIND);
    const fetchesBefore = fake.calls.getCodeMap.length;

    fake.emit.onStalenessProgress({
      type: 'graphService:stalenessProgress',
      path: PROJECT,
      updated: [{ id: NODE_ID, stale: true }],
    });

    // Both surfaces carry it: the card on the canvas and the open panel, which
    // holds its own copy of the Node and would otherwise stay frozen.
    await waitFor(() => assert.equal(screen.getAllByText(/Summary may be stale/).length, 2), FIND);
    assert.equal(screen.queryByText('Not stale.'), null);
    assert.equal(fake.calls.getCodeMap.length, fetchesBefore, 'patched in place, never refetched');
  });

  it('clears the indicator again when a later pass finds the Node fresh', async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props({ mode: 'codeMap' })} />);
    await openDetail();
    await waitFor(() => assert.ok(screen.getByText('Not stale.')), FIND);

    const batch = (stale: boolean) =>
      fake.emit.onStalenessProgress({
        type: 'graphService:stalenessProgress',
        path: PROJECT,
        updated: [{ id: NODE_ID, stale }],
      });
    batch(true);
    await waitFor(() => assert.equal(screen.getAllByText(/Summary may be stale/).length, 2), FIND);
    batch(false);
    await waitFor(() => assert.ok(screen.getByText('Not stale.')), FIND);
  });

  it('ignores a batch for another project', async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props({ mode: 'codeMap' })} />);
    await openDetail();
    await waitFor(() => assert.ok(screen.getByText('Not stale.')), FIND);

    fake.emit.onStalenessProgress({
      type: 'graphService:stalenessProgress',
      path: '/fixture/some-other-project',
      updated: [{ id: NODE_ID, stale: true }],
    });

    assert.ok(screen.getByText('Not stale.'));
  });

  it('subscribes exactly once for the open project', async () => {
    const fake = healthAuditFake();
    render(<CodeMap {...props({ mode: 'codeMap' })} />);
    await openDetail();
    assert.equal(fake.subscriberCount('onStalenessProgress'), 1);
  });
});
