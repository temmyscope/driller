/**
 * W-005: `detectStaleness` reports each verdict it reaches, so the renderer
 * can patch an already-drawn map instead of waiting for the next fetch.
 *
 * Before this, the pass wrote `stale` into the Node record and told nobody.
 * `lookup_node` derives live from that record, so after a re-index the agent
 * surface said `stale: true` while the human's Node card showed no Staleness
 * Indicator until the map was fetched again — the agent and the human
 * disagreeing, which is the failure FR15 exists to prevent.
 *
 * Driven against the real record store and real files in a temp dir: the
 * scenario is a summarized function whose source is then edited, which is the
 * only way staleness ever becomes true.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { CodeMapNode, StalenessProgressUpdate } from '@driller/ipc-contracts';

import {
  flushNodeRecordStore,
  getNodeRecord,
  initNodeRecordStore,
  mergeNodeRecord,
  setActiveProject,
} from './node-record-store';
import { captureSourceBaseline, detectStaleness } from './summary-generator';

const SOURCE = ['export function handleRequest() {', '  return serviceA();', '}', ''].join('\n');
const EDITED = ['export function handleRequest() {', '  return serviceB();', '}', ''].join('\n');

let userData: string;
let project: string;

const NODE: CodeMapNode = {
  id: 'src/entry.ts::handleRequest',
  name: 'handleRequest',
  file: 'src/entry.ts',
  startLine: 1,
  endLine: 3,
  kind: 'Function',
  summaryStatus: 'ready',
  riskSignals: [],
} as CodeMapNode;

const never = () => false;

function sourcePath(): string {
  return path.join(project, 'src', 'entry.ts');
}

/** Every batch `detectStaleness` reported, flattened. */
async function verdictsFrom(run: (onProgress: (updated: StalenessProgressUpdate[]) => void) => Promise<void>) {
  const batches: StalenessProgressUpdate[][] = [];
  await run((updated) => batches.push(updated));
  return { batches, updates: batches.flat() };
}

before(() => {
  userData = mkdtempSync(path.join(os.tmpdir(), 'driller-staleness-userdata-'));
  project = mkdtempSync(path.join(os.tmpdir(), 'driller-staleness-project-'));
  mkdirSync(path.join(project, 'src'), { recursive: true });
  initNodeRecordStore(userData);
});

after(async () => {
  // The store's debounced write would otherwise re-create `userData` once
  // it fires, after the directory is gone.
  await flushNodeRecordStore();
  for (const dir of [userData, project]) {
    rmSync(dir, { recursive: true, force: true });
  }
});

beforeEach(async () => {
  writeFileSync(sourcePath(), SOURCE, 'utf8');
  await setActiveProject(path.join(project, `run-${Math.random().toString(36).slice(2)}`));
  mergeNodeRecord(NODE.id, {
    summary: {
      text: 'Handles a request.',
      model: 'test-model',
      generatedAt: '2026-11-10T00:00:00.000Z',
      ...(await captureSourceBaseline(project, NODE)),
    },
  });
});

describe('detectStaleness reports its verdicts (W-005)', () => {
  it('says nothing while the source still matches the summary it was generated from', async () => {
    // The first pass does settle the record from "not evaluated" to false, so
    // that one verdict is reported; a second pass has nothing new to say.
    await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));
    const { updates } = await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));
    assert.deepEqual(updates, []);
  });

  it('reports the Node as stale once its source is edited, which is what the card needs to redraw', async () => {
    await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));
    writeFileSync(sourcePath(), EDITED, 'utf8');

    const { updates } = await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));
    assert.deepEqual(updates, [{ id: NODE.id, stale: true }]);
    assert.equal(getNodeRecord(NODE.id)?.stale, true, 'and persisted, as before');
  });

  it('reports a Node going back to fresh when it is edited back', async () => {
    await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));
    writeFileSync(sourcePath(), EDITED, 'utf8');
    await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));

    writeFileSync(sourcePath(), SOURCE, 'utf8');
    const { updates } = await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));
    assert.deepEqual(updates, [{ id: NODE.id, stale: false }]);
  });

  it('says nothing about a Node it cannot evaluate: no summary, so no baseline to compare against', async () => {
    const unjudged = { ...NODE, id: 'src/entry.ts::noSummary' };
    const { updates } = await verdictsFrom((onProgress) =>
      detectStaleness(project, [unjudged], never, onProgress),
    );
    assert.deepEqual(updates, []);
  });

  it('reports nothing at all once the pass is superseded, even for a Node that did drift', async () => {
    await verdictsFrom((onProgress) => detectStaleness(project, [NODE], never, onProgress));
    writeFileSync(sourcePath(), EDITED, 'utf8');

    const { updates } = await verdictsFrom((onProgress) =>
      detectStaleness(project, [NODE], () => true, onProgress),
    );
    assert.deepEqual(updates, [], 'a superseded pass must not patch the map it no longer belongs to');
  });

  it('works with no reporter at all, so the write path is unchanged for callers that do not want one', async () => {
    writeFileSync(sourcePath(), EDITED, 'utf8');
    await detectStaleness(project, [NODE], never);
    assert.equal(getNodeRecord(NODE.id)?.stale, true);
  });
});
