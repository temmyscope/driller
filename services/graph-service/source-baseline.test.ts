/**
 * W-007 / W-008: the staleness baseline — the file's mtime, size and the
 * hash of the Node's source — recorded with a summary, so a later fetch can
 * tell the summary is stale.
 *  - W-008: the file's stat and its contents were read at the same time, so
 *    an edit landing between them recorded an mtime from one version and a
 *    hash from another. They are now read stat → contents → stat, and only
 *    a read the file did not move under is kept.
 *  - W-007: the baseline was taken after the summary, from a fresh read, so
 *    an edit made while the model worked was recorded as what it saw. It is
 *    now taken before, so such an edit shows as stale.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { captureSourceBaseline, detectStaleness, generateSummaries } from './summary-generator';
import { getNodeRecord, mergeNodeRecord } from './node-record-store';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function projectWith(source: string): { root: string; node: CodeMapNode } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'driller-baseline-'));
  made.push(root);
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'orders.ts'), source);
  const id = `src.orders.save.${made.length}`;
  return {
    root,
    node: { id, name: 'save', file: 'src/orders.ts', startLine: 1, endLine: 3, kind: 'Function', summaryStatus: 'pending', riskSignals: [] } as CodeMapNode,
  };
}

const V1 = 'export function save() {\n  return 1;\n}\n';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('W-008: a baseline describes one moment of the file', () => {
  it('a file that does not move: its stat and the hash of the Node’s lines', async () => {
    const { root, node } = projectWith(V1);
    const stats = statSync(path.join(root, 'src', 'orders.ts'));
    assert.deepEqual(await captureSourceBaseline(root, node), {
      sourceMtimeMs: stats.mtimeMs,
      sourceSize: stats.size,
      sourceHash: sha(V1.trimEnd()),
    });
  });

  it('a file that moved while it was read is read again, and the steady read is kept', async () => {
    const { root, node } = projectWith(V1);
    let calls = 0;
    const stat = async () => {
      calls += 1;
      // The first read is straddled by an edit (its before and after stats differ); the second is steady.
      return calls === 1 ? { mtimeMs: 1, size: 10 } : { mtimeMs: 2, size: 20 };
    };
    assert.deepEqual(await captureSourceBaseline(root, node, { stat }), { sourceMtimeMs: 2, sourceSize: 20, sourceHash: sha(V1.trimEnd()) });
    assert.equal(calls, 4, 'stat, read, stat — twice');
  });

  it('a file that never holds still records no baseline rather than a mixed one', async () => {
    const { root, node } = projectWith(V1);
    let calls = 0;
    const stat = async () => ({ mtimeMs: (calls += 1), size: 10 });
    assert.equal(await captureSourceBaseline(root, node, { stat }), undefined);
  });
});

describe('W-007: an edit made while the model worked shows as stale', () => {
  it('the summary is recorded against the file as it was before, so the edit is caught', async () => {
    const { root, node } = projectWith(V1);
    await generateSummaries({
      projectRoot: root,
      nodes: [node],
      coverageGapFiles: new Set<string>(),
      modelName: 'test-model',
      onProgress: () => {},
      summarize: async () => {
        // The user saves an edit while the model is working.
        await new Promise((resolve) => setTimeout(resolve, 15));
        writeFileSync(path.join(root, 'src', 'orders.ts'), 'export function save() {\n  return 2;\n}\n');
        return { kind: 'success', text: 'Saves an order.' };
      },
    });
    assert.equal(getNodeRecord(node.id)?.summary?.text, 'Saves an order.');
    assert.equal(getNodeRecord(node.id)?.summary?.sourceHash, sha(V1.trimEnd()), 'the baseline is the source the model was given');
    const stale: string[] = [];
    await detectStaleness(root, [node], () => false, (updates) => stale.push(...updates.filter((u) => u.stale).map((u) => u.id)));
    assert.deepEqual(stale, [node.id], 'and the edit made meanwhile shows as stale');
  });
});

/**
 * W-009: the staleness pass reads a Node's record, then awaits the file, then
 * writes its verdict. A summary written in that gap (a regeneration finishing)
 * must not be judged against the summary it replaced.
 */
describe('W-009: a summary written while the staleness pass checks the file keeps its own verdict', () => {
  it('a fresh summary of the edited source is not marked stale by a verdict about the old one', async () => {
    const V2 = 'export function save() {\n  return 2;\n}\n';
    const { root, node } = projectWith(V1);
    const before = await captureSourceBaseline(root, node);
    mergeNodeRecord(node.id, { summary: { text: 'Returns one.', model: 'test-model', generatedAt: '2026-11-23T10:00:00.000Z', ...before } });
    // The user edits the file; the old summary is now out of date.
    writeFileSync(path.join(root, 'src', 'orders.ts'), V2);
    const after = await captureSourceBaseline(root, node);

    const updates: Array<{ id: string; stale: boolean }> = [];
    const pass = detectStaleness(root, [node], () => false, (batch) => updates.push(...batch));
    // A regeneration of the edited source lands while the pass awaits the file.
    mergeNodeRecord(node.id, { summary: { text: 'Returns two.', model: 'test-model', generatedAt: '2026-11-23T10:00:05.000Z', ...after } });
    await pass;

    assert.notEqual(getNodeRecord(node.id)?.stale, true, 'the new summary describes the file as it is');
    assert.deepEqual(updates, [], 'and no card is told it went stale');
  });
});
