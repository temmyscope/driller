/**
 * W-039: a Node whose summary genuinely could not be generated — the source
 * could not be read, the model call threw, or the model returned nothing —
 * used to stay "pending" with nothing to tell it from a Node still in the
 * queue. The failure is now recorded with its reason, reported to the
 * renderer like a finished summary, and shown on the map until a later
 * attempt succeeds.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import Anthropic from '@anthropic-ai/sdk';
import type { CodeMapNode, SummaryProgressUpdate } from '@driller/ipc-contracts';

import { annotateNodesWithSummaryState, generateSummaries, type SummarizeFn } from './summary-generator';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function projectWithOneFunction(): { root: string; node: CodeMapNode } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'driller-summary-failure-'));
  made.push(root);
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'invoice.ts'), 'export function total(lines) {\n  return lines.length;\n}\n');
  return {
    root,
    node: {
      id: `src.invoice.total.${made.length}`,
      name: 'total',
      file: 'src/invoice.ts',
      startLine: 1,
      endLine: 3,
      kind: 'Function',
      summaryStatus: 'pending',
      riskSignals: [],
    } as CodeMapNode,
  };
}

async function runWith(root: string, node: CodeMapNode, summarize: SummarizeFn): Promise<SummaryProgressUpdate[]> {
  const reported: SummaryProgressUpdate[] = [];
  await generateSummaries({
    projectRoot: root,
    nodes: [node],
    coverageGapFiles: new Set<string>(),
    modelName: 'test-model',
    onProgress: (updated) => reported.push(...updated),
    summarize,
  });
  return reported;
}

const shown = (node: CodeMapNode) => annotateNodesWithSummaryState([node], new Set<string>())[0]!;

describe('W-039: a summary that could not be generated says so', () => {
  it('a model call that throws: the Node is reported and shown as failed, with why', async () => {
    const { root, node } = projectWithOneFunction();
    const reported = await runWith(root, node, async () => {
      throw new Error('llama context exhausted');
    });
    assert.deepEqual(reported, [{ id: node.id, failure: 'The model call failed: llama context exhausted' }]);
    assert.equal(shown(node).summaryStatus, 'pending', 'still pending: a later run tries it again');
    assert.equal(shown(node).summaryFailure, 'The model call failed: llama context exhausted');
  });

  it('W-180: a cloud call Anthropic refuses is shown as a sentence, not the raw response body', async () => {
    const { root, node } = projectWithOneFunction();
    const credit = 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.';
    const reported = await runWith(root, node, async () => {
      throw new Anthropic.BadRequestError(
        400,
        { type: 'error', error: { type: 'invalid_request_error', message: credit }, request_id: 'req_011ChimA1gX5VbwwGdfmU3V8' },
        undefined,
        new Headers(),
      );
    });
    assert.deepEqual(reported, [{ id: node.id, failure: `The model call failed: Anthropic refused the request. ${credit}` }]);
  });

  it('a model that returns nothing usable', async () => {
    const { root, node } = projectWithOneFunction();
    const reported = await runWith(root, node, async () => ({ kind: 'degenerate', reason: 'empty' }));
    assert.deepEqual(reported, [{ id: node.id, failure: 'The model returned no usable text.' }]);
  });

  it('a model that ran out of time', async () => {
    const { root, node } = projectWithOneFunction();
    const reported = await runWith(root, node, async () => ({ kind: 'degenerate', reason: 'timeout' }));
    assert.deepEqual(reported, [{ id: node.id, failure: 'The model took too long and was stopped.' }]);
  });

  it('a source that could not be read', async () => {
    const { root, node } = projectWithOneFunction();
    const reported = await runWith(root, node, async () => ({ kind: 'unreadable' }));
    assert.deepEqual(reported, [{ id: node.id, failure: 'Its source could not be read — the file may have changed since it was indexed.' }]);
  });

  it('a later attempt that succeeds clears the failure', async () => {
    const { root, node } = projectWithOneFunction();
    await runWith(root, node, async () => ({ kind: 'degenerate', reason: 'empty' }));
    const reported = await runWith(root, node, async () => ({ kind: 'success', text: 'Counts the lines on an invoice.' }));
    assert.deepEqual(reported, [{ id: node.id, summary: 'Counts the lines on an invoice.' }]);
    assert.equal(shown(node).summaryStatus, 'ready');
    assert.equal(shown(node).summaryFailure, undefined);
  });

  it('a run superseded while the model worked records nothing — the request was cut on purpose', async () => {
    const { root, node } = projectWithOneFunction();
    let superseded = false;
    const reported: SummaryProgressUpdate[] = [];
    await generateSummaries({
      projectRoot: root,
      nodes: [node],
      coverageGapFiles: new Set<string>(),
      modelName: 'test-model',
      onProgress: (updated) => reported.push(...updated),
      isSuperseded: () => superseded,
      summarize: async () => {
        superseded = true;
        throw new Error('aborted');
      },
    });
    assert.deepEqual(reported, []);
    assert.equal(shown(node).summaryFailure, undefined);
  });
});
