/**
 * W-003: a judgment that lands after the map was fetched is patched into the
 * already-rendered Node, and must land exactly where the fetch would have put
 * it. `buildRiskSignals` orders a Node's signals deterministic-first, then
 * `recordBackedSignals`' tail — the judgment, then ingested findings — and
 * `lookup_node` rebuilds them through that same code for FR15 parity. A patch
 * that appended instead would leave the human UI ordering its signals one way
 * and the agent surface the other, which is the parity class of bug P0-4 was
 * about. These tests pin the position, not the mechanics.
 *
 * Run by `npm test` through `scripts/ts-test-loader.mjs`, which is what lets a
 * `.ts` test import from a `.tsx` module.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CodeMapNode, IngestedRiskSignal, RiskSignal } from '@driller/ipc-contracts';

import { riskCountForNode } from './healthAudit';
import { applyLlmJudgment } from './riskSignals';

const LOCATION = { file: 'src/handler.ts', startLine: 10, endLine: 40 };

const COMPLEXITY: RiskSignal = { family: 'deterministic', type: 'complexity', value: 9, severity: 'moderate', location: LOCATION };
const HOTSPOT: RiskSignal = { family: 'deterministic', type: 'hotspot', value: 31, severity: 'severe', location: LOCATION };
const FINDING: IngestedRiskSignal = {
  family: 'ingested',
  severity: 'major',
  sourceTool: 'codeRabbit',
  finding: 'Unchecked error path.',
  location: LOCATION,
};

function node(signals: RiskSignal[]): CodeMapNode {
  return {
    id: 'src/handler.ts::handleRequest',
    name: 'handleRequest',
    kind: 'Function',
    file: LOCATION.file,
    startLine: LOCATION.startLine,
    endLine: LOCATION.endLine,
    summaryStatus: 'ready',
    riskSignals: signals,
  } as CodeMapNode;
}

/** Where each family sits, as a sequence — the property the fetch guarantees. */
function families(n: CodeMapNode): string[] {
  return n.riskSignals.map((signal) => signal.family);
}

describe('applyLlmJudgment', () => {
  it('puts the judgment where a fetch would: after the deterministic signals, before the ingested findings', () => {
    const patched = applyLlmJudgment(node([COMPLEXITY, HOTSPOT, FINDING]), 'Recursion has no base case.');
    assert.deepEqual(families(patched), ['deterministic', 'deterministic', 'llm-judgment', 'ingested']);
  });

  it('appends when the Node carries no ingested findings, and leads when it carries no deterministic signals', () => {
    assert.deepEqual(families(applyLlmJudgment(node([COMPLEXITY]), 'Slow path.')), ['deterministic', 'llm-judgment']);
    assert.deepEqual(families(applyLlmJudgment(node([FINDING]), 'Slow path.')), ['llm-judgment', 'ingested']);
    assert.deepEqual(families(applyLlmJudgment(node([]), 'Slow path.')), ['llm-judgment']);
  });

  it('carries the judgment text and the Node’s own source range, as the generator does', () => {
    const [signal] = applyLlmJudgment(node([]), 'Recursion has no base case.').riskSignals;
    assert.deepEqual(signal, {
      family: 'llm-judgment',
      judgment: 'Recursion has no base case.',
      location: LOCATION,
    });
  });

  it('replaces a judgment already on the Node rather than adding a second one', () => {
    const once = applyLlmJudgment(node([COMPLEXITY, FINDING]), 'First read.');
    const twice = applyLlmJudgment(once, 'Second read.');
    assert.deepEqual(families(twice), ['deterministic', 'llm-judgment', 'ingested']);
    assert.equal(twice.riskSignals.filter((signal) => signal.family === 'llm-judgment').length, 1);
    assert.deepEqual(
      twice.riskSignals.find((signal) => signal.family === 'llm-judgment'),
      { family: 'llm-judgment', judgment: 'Second read.', location: LOCATION },
    );
  });

  it('raises the Health Audit count by one, which is the under-count this closes', () => {
    const before = node([COMPLEXITY, HOTSPOT, FINDING]);
    assert.equal(riskCountForNode(before), 2, 'two deterministic signals; the ingested finding is Epic 3, not counted');
    assert.equal(riskCountForNode(applyLlmJudgment(before, 'Recursion has no base case.')), 3);
  });

  it('applies a blank judgment verbatim, and the heatmap still does not count it', () => {
    const patched = applyLlmJudgment(node([COMPLEXITY]), '   ');
    assert.equal(patched.riskSignals.filter((signal) => signal.family === 'llm-judgment').length, 1);
    assert.equal(riskCountForNode(patched), 1, 'a whitespace-only judgment renders nothing, so it is not counted');
  });

  it('leaves the Node object identical when the judgment it already carries is the same text', () => {
    const already = applyLlmJudgment(node([COMPLEXITY]), 'Same read.');
    assert.equal(applyLlmJudgment(already, 'Same read.'), already, 'no new object, so no pointless re-render');
  });
});
