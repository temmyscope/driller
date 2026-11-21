/**
 * W-125: `get_coverage_summary` answers from a cache filled when an index
 * finishes. It must say what the backend reported for this index — never a
 * previous index's summary — and say plainly when there is none.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`).
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { FIXTURE_GAP_PATHS } from './scoped-code-map-fixture';
import { index, makeFixtureProject, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
const harness = globalThis as {
  __harnessNoCoverage?: boolean;
  __harnessIndexGate?: Promise<void>;
  __harnessIndexCalls?: { repoPath: string }[];
};
let indexModule: typeof import('./index') | undefined;

after(async () => {
  harness.__harnessNoCoverage = undefined;
  harness.__harnessIndexGate = undefined;
  await removeHarnessTempDirs();
});

before(async () => {
  indexModule = await startIndexTs(PROJECT);
});

describe('W-125: the coverage summary an agent gets', () => {
  it('after an index, it is what the backend reported for it: every skipped and partly parsed file', () => {
    assert.deepEqual(indexModule!.getCoverageSummaryResult(PROJECT), {
      status: 'ok',
      coverage: {
        skippedCount: 0,
        parsePartialCount: FIXTURE_GAP_PATHS.length,
        gapPaths: FIXTURE_GAP_PATHS.map((path) => ({ path, reason: 'parse-partial' })),
      },
    });
  });

  it('while a new index runs, the last one’s summary is not served as if it were current', async () => {
    let release = (): void => {};
    harness.__harnessIndexGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = harness.__harnessIndexCalls?.length ?? 0;
    send({ type: 'graphService:index', path: PROJECT, activeBackend: 'local' });
    await waitFor(() => harness.__harnessIndexCalls?.slice(calls).find((call) => call.repoPath === PROJECT), 'the backend call');
    assert.deepEqual(indexModule!.getCoverageSummaryResult(PROJECT), { status: 'unavailable' });
    harness.__harnessIndexGate = undefined;
    release();
    await waitFor(() => (indexModule!.getCoverageSummaryResult(PROJECT).status === 'ok' ? true : undefined), 'the new summary');
    assert.equal(indexModule!.getCoverageSummaryResult(PROJECT).status, 'ok');
  });

  it('an index whose coverage follow-up failed answers unavailable, not an error and not an empty summary', async () => {
    harness.__harnessNoCoverage = true;
    await index(PROJECT);
    assert.deepEqual(indexModule!.getCoverageSummaryResult(PROJECT), { status: 'unavailable' });
    harness.__harnessNoCoverage = undefined;
  });
});
