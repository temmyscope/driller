/**
 * W-174: every Path Trace re-fetched the whole graph from the backend. On
 * driller's own map (1,479 Nodes) that took about 3.8 s per trace, whatever
 * was traced, measured live 2026-11-24 through `trace_path`. Since P5-b the
 * Code Map itself is served from the raw cache between real fetches, so the
 * fresh fetch also meant a trace could walk a different graph than the map
 * on screen.
 *
 * A trace now walks the map on screen: the raw cache, under the same rule
 * that lets a Code Map request use it (the active project's current index
 * generation, not fetched mid-index, built under the live scope). With no
 * such cache, a trace fetches as before.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`), whose stubbed
 * backend counts fetches. Among the fixture's calls are w1 -> w3 (web) and
 * w1 -> s1 -> s2 -> s3 (api) -> u1 (lib).
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { SCOPED_MAP_FIXTURE } from './scoped-code-map-fixture';
import { fetchMap, makeFixtureProject, removeHarnessTempDirs, send, startIndexTs, trace } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
const harness = globalThis as { __harnessFetchCount?: number; __harnessFixtureOverride?: unknown };
const fetches = (): number => harness.__harnessFetchCount ?? 0;

type Found = { status: 'found'; path: string[] };
const tracedIds = (result: unknown): string[] => {
  assert.equal((result as { status: string }).status, 'found', JSON.stringify(result));
  return [...(result as Found).path].sort();
};

let indexModule: typeof import('./index') | undefined;
/** What a trace of w1 returned from a fresh fetch of the fixture's graph. */
let fromFreshFetch: string[] = [];

after(async () => {
  delete harness.__harnessFixtureOverride;
  await removeHarnessTempDirs();
});

before(async () => {
  indexModule = await startIndexTs(PROJECT);
});

describe('W-174: Path Trace walks the map on screen instead of re-fetching it', () => {
  it('right after an index, before the map has been fetched, a trace fetches the graph itself', async () => {
    assert.equal(indexModule!.getActiveRawCodeMap(), null, 'no map has been fetched yet');
    const before = fetches();
    fromFreshFetch = tracedIds(await trace(PROJECT, 'w1'));
    assert.ok(['w3', 's1', 's2', 's3', 'u1'].every((id) => fromFreshFetch.includes(id)), fromFreshFetch.join(', '));
    assert.equal(fetches(), before + 1);
  });

  it('once the map is on screen, a trace makes no fetch and follows the calls the map shows, even after the backend’s graph has moved on', async () => {
    await fetchMap();
    // The backend now says w1 no longer calls s1; the map on screen still does.
    harness.__harnessFixtureOverride = {
      ...structuredClone(SCOPED_MAP_FIXTURE),
      edges: SCOPED_MAP_FIXTURE.edges.filter((edge) => !(edge.source === 'w1' && edge.target === 's1')),
    };
    const before = fetches();
    try {
      assert.deepEqual(tracedIds(await trace(PROJECT, 'w1')), fromFreshFetch, 'w1 still reaches s1 and what s1 calls');
      assert.ok(tracedIds(await trace(PROJECT, 's1')).includes('u1'));
      assert.equal(fetches(), before, 'two traces, no fetch');
    } finally {
      delete harness.__harnessFixtureOverride;
    }
  });

  it('after a scope save, before the map is fetched again, a trace fetches and stays inside the new scope', async () => {
    send({ type: 'graphService:scopeChanged', path: PROJECT, includedPaths: ['web'] });
    const before = fetches();
    assert.deepEqual(tracedIds(await trace(PROJECT, 'w1')), ['w1', 'w3']);
    assert.equal(fetches(), before + 1);
  });
});
