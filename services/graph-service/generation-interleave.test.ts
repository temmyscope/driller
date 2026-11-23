/**
 * W-046: a project's summary run and judgment run share one model, so they
 * share one queue that runs one generation at a time. Both enqueue every
 * Node at once, and the queue ran them in the order they arrived: whichever
 * run reached its enqueue first — a race between the two start functions —
 * made the other wait behind its entire batch. On a large project under the
 * local model, that left Health Audit (where a first open lands) without a
 * single judgment until every summary was written.
 *
 * Now the two take turns, Node by Node, whichever started first.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { generateJudgments } from './judgment-generator';
import { generateSummaries, type SummarizeFn } from './summary-generator';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

let projects = 0;
function projectWithThreeFunctions(): { root: string; nodes: CodeMapNode[] } {
  projects += 1;
  const root = mkdtempSync(path.join(os.tmpdir(), 'driller-interleave-'));
  made.push(root);
  mkdirSync(path.join(root, 'src'), { recursive: true });
  const names = ['parse', 'price', 'ship'];
  writeFileSync(path.join(root, 'src', 'order.ts'), names.map((name) => `export function ${name}() {\n  return 0;\n}\n`).join(''));
  const nodes = names.map(
    (name, i) =>
      ({
        id: `src.order.${name}.${projects}`,
        name,
        file: 'src/order.ts',
        startLine: i * 3 + 1,
        endLine: i * 3 + 3,
        kind: 'Function',
        summaryStatus: 'pending',
        riskSignals: [],
      }) as CodeMapNode,
  );
  return { root, nodes };
}

/** Runs both, started in `order`, and returns which generations the model was asked for, in order. */
async function runBoth(order: 'summaries first' | 'judgments first'): Promise<string[]> {
  const { root, nodes } = projectWithThreeFunctions();
  const asked: string[] = [];
  const model =
    (what: 'summary' | 'judgment'): SummarizeFn =>
    async (node) => {
      asked.push(`${what} ${node.name}`);
      await new Promise((resolve) => setTimeout(resolve, 1));
      return { kind: 'success', text: `A ${what} of ${node.name}.` };
    };
  const summaries = () =>
    generateSummaries({ projectRoot: root, nodes, coverageGapFiles: new Set(), modelName: 'm', onProgress: () => {}, summarize: model('summary') });
  const judgments = () =>
    generateJudgments({ projectRoot: root, nodes, coverageGapFiles: new Set(), modelName: 'm', onProgress: () => {}, judge: model('judgment') });
  const runs = order === 'summaries first' ? [summaries(), judgments()] : [judgments(), summaries()];
  await Promise.all(runs);
  return asked;
}

describe('W-046: summaries and judgments take turns on the one model', () => {
  it('started summaries first, a judgment follows each summary rather than the whole batch', async () => {
    assert.deepEqual(await runBoth('summaries first'), [
      'summary parse',
      'judgment parse',
      'summary price',
      'judgment price',
      'summary ship',
      'judgment ship',
    ]);
  });

  it('started judgments first, the same turns — the order no longer depends on which run enqueued first', async () => {
    assert.deepEqual(await runBoth('judgments first'), [
      'judgment parse',
      'summary parse',
      'judgment price',
      'summary price',
      'judgment ship',
      'summary ship',
    ]);
  });
});
