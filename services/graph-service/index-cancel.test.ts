/**
 * W-028: an index can run for up to 30 minutes, and nothing could stop it.
 * Opening another project mid-index discarded the first one's result but left
 * its backend call running — and started a second call beside it, which this
 * backend's single-instance lock is likely to refuse. Closing the project
 * left it running too.
 *
 * Now a different project's index cancels the one running, waits for it to
 * stop, and only then starts; closing the project cancels its index. A
 * cancelled index posts no error: nobody is waiting for that project.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`), whose stub
 * backend rejects when the call's signal aborts, as the real client does
 * (`mcp-client.index.test.ts` pins that against a stub process).
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

import { makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor, type Posted } from './scoped-code-map-harness';

const harness = globalThis as {
  __harnessIndexGate?: Promise<void>;
  __harnessIndexCalls?: { repoPath: string; signal?: AbortSignal }[];
  __harnessIndexMaxRunning?: number;
  __harnessIndexStopMs?: number;
};

const SHOP = makeFixtureProject();
const CAFE = makeFixtureProject();

const statuses = (from: number, projectPath: string): string[] =>
  posted
    .slice(from)
    .filter((message: Posted) => message.type === undefined && (message as { path?: string }).path === projectPath)
    .map((message) => message.state ?? '');

/** Starts indexing `projectPath` and holds it in the backend until released. */
async function startHeldIndex(projectPath: string): Promise<{ signal: AbortSignal; release: () => void }> {
  let release!: () => void;
  harness.__harnessIndexGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = harness.__harnessIndexCalls?.length ?? 0;
  send({ type: 'graphService:index', path: projectPath, activeBackend: 'local' });
  const call = await waitFor(() => harness.__harnessIndexCalls?.slice(calls).find((c) => c.repoPath === projectPath), 'the backend call');
  assert.ok(call.signal, 'the backend call can be cancelled');
  return { signal: call.signal, release };
}

after(removeHarnessTempDirs);

before(async () => {
  await startIndexTs(SHOP);
});

afterEach(() => {
  harness.__harnessIndexGate = undefined;
  harness.__harnessIndexMaxRunning = 0;
  harness.__harnessIndexStopMs = undefined;
});

describe('W-028: an index that is running can be stopped', () => {
  it('opening another project mid-index cancels the first, then indexes the second, never both at once', { timeout: 20_000 }, async () => {
    harness.__harnessIndexMaxRunning = 0;
    const from = posted.length;
    const shop = await startHeldIndex(SHOP);

    harness.__harnessIndexGate = undefined;
    send({ type: 'graphService:index', path: CAFE, activeBackend: 'local' });

    await waitFor(() => (statuses(from, CAFE).includes('indexed') ? true : undefined), 'the second project to be indexed');
    assert.equal(shop.signal.aborted, true, 'the first index was cancelled');
    assert.equal(harness.__harnessIndexMaxRunning, 1, 'the two backend calls never ran at once');
    assert.deepEqual(statuses(from, SHOP), ['indexing'], 'no error is shown for the project left behind');
    shop.release();
  });

  it('closing the project mid-index cancels it, and shows no error', { timeout: 20_000 }, async () => {
    const from = posted.length;
    const shop = await startHeldIndex(SHOP);

    send({ type: 'graphService:projectClosed', path: SHOP });

    await waitFor(() => (shop.signal.aborted ? true : undefined), 'the index to be cancelled');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(statuses(from, SHOP), ['indexing']);
    shop.release();
  });

  it('a Retry of the same project mid-index still leaves the running index alone', { timeout: 20_000 }, async () => {
    const from = posted.length;
    const shop = await startHeldIndex(SHOP);
    const calls = harness.__harnessIndexCalls?.length ?? 0;

    send({ type: 'graphService:index', path: SHOP, activeBackend: 'local' });
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.equal(shop.signal.aborted, false);
    assert.equal(harness.__harnessIndexCalls?.length, calls, 'no second backend call');
    shop.release();
    await waitFor(() => (statuses(from, SHOP).includes('indexed') ? true : undefined), 'the index to finish');
  });

  it('a scope saved for the new project while the old index is still stopping is the one it opens with', { timeout: 20_000 }, async () => {
    harness.__harnessIndexStopMs = 150;
    const from = posted.length;
    const shop = await startHeldIndex(SHOP);

    harness.__harnessIndexGate = undefined;
    send({ type: 'graphService:index', path: CAFE, activeBackend: 'local', includedPaths: [] });
    send({ type: 'graphService:scopeChanged', path: CAFE, includedPaths: ['web'] });
    await waitFor(() => (statuses(from, CAFE).includes('indexed') ? true : undefined), 'the second project to be indexed');

    const mapFrom = posted.length;
    send({ type: 'graphService:getCodeMap' });
    const map = await waitFor(() => posted.slice(mapFrom).find((message) => message.type === 'graphService:codeMap'), 'the map');
    const files = new Set((map.nodes as { file: string }[]).map((node) => node.file.split('/')[0]));
    assert.deepEqual([...files], ['web'], 'opened with the scope saved while waiting, not the older one the request carried');
    shop.release();
  });
});
