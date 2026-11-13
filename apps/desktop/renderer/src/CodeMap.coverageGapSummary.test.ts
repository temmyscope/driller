/**
 * W-033: a Node whose file re-entered the coverage-gap set used to lose its
 * summary from view — `classifyNode` answered 'coverage-gap' before it ever
 * looked at the record, and the card read "Coverage gap — no summary" though
 * one was stored. The summary describes the function's source, which a
 * partial parse does not change, so the card shows it, with the gap said
 * beside it. Rendered hooklessly (`renderTree`).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { CodeMapNodeCard } from './CodeMap';
import { renderTree, textOf } from './testRender';

const noop = () => {};

function gapNode(summary?: string): CodeMapNode {
  return {
    id: 'charge',
    name: 'charge',
    file: 'billing/pay.ts',
    startLine: 1,
    endLine: 9,
    kind: 'Function',
    summaryStatus: 'coverage-gap',
    ...(summary === undefined ? {} : { summary }),
    riskSignals: [],
  };
}

function summaryLines(node: CodeMapNode): string[] {
  const root = CodeMapNodeCard({
    data: {
      node,
      onActivate: noop,
      onShowNeighbors: noop,
      onOpenSource: noop,
      callerCount: 0,
      calleeCount: 0,
      noSummaryBackendAvailable: false,
      cloudSelectedNoKey: false,
      showDeterministicSignals: true,
      showLlmJudgment: true,
      showIngestedFindings: true,
      isChanged: false,
    },
  } as never);
  return renderTree(root)
    .filter((element) => typeof element.props.className === 'string' && element.props.className.split(/\s+/).includes('code-map__node-summary'))
    .map((element) => textOf(element));
}

describe('W-033: the card of a Node in the coverage gap', () => {
  it('with a summary stored: shows it, and says the file is only partly indexed', () => {
    assert.deepEqual(summaryLines(gapNode('Charges the card.')), [
      'Charges the card.',
      '⚠ Coverage gap — this file is only partly indexed',
    ]);
  });

  it('with none: says there is no summary, as before', () => {
    assert.deepEqual(summaryLines(gapNode()), ['⚠ Coverage gap — no summary']);
  });
});
