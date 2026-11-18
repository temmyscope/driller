/**
 * W-090: a Node's record (its summary, judgment, staleness and PR-bot
 * findings) outlives the Node. A function deleted or renamed and then
 * re-indexed left its record behind for the life of the project.
 *
 * Records go once the backend's own graph no longer has their Node — never
 * because the map hides it: a narrower scope, or a graph read while an index
 * is still writing it, must cost no one a summary they paid for.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`), with the
 * backend's graph swapped per test (`__harnessFixtureOverride`). The model
 * download never settles, so no generation writes records of its own here.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

import { SCOPED_MAP_FIXTURE } from './scoped-code-map-fixture';
import { index, makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor, type Posted } from './scoped-code-map-harness';

const harness = globalThis as { __harnessFixtureOverride?: unknown; __harnessIndexGate?: Promise<void> };
const PROJECT = makeFixtureProject();
const SUMMARY = {
  text: 'Charges the card.',
  model: 'fixture-model',
  generatedAt: '2026-11-18T00:00:00.000Z',
  sourceHash: 'h',
  sourceMtimeMs: 1,
  sourceSize: 1,
};
const REPLY_TYPES = ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError'];

/** The backend's graph with `ids` gone, as after deleting or renaming those functions. */
const graphWithout = (...ids: string[]) => ({
  ...structuredClone(SCOPED_MAP_FIXTURE),
  nodes: SCOPED_MAP_FIXTURE.nodes.filter((node) => !ids.includes(node.id)),
  edges: SCOPED_MAP_FIXTURE.edges.filter((edge) => !ids.includes(edge.source) && !ids.includes(edge.target)),
});

async function requestMap(): Promise<Posted> {
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  const reply = await waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
  assert.equal(reply.type, 'graphService:codeMap');
  return reply;
}

async function store() {
  return import('./node-record-store');
}

after(removeHarnessTempDirs);

before(async () => {
  await startIndexTs(PROJECT);
  await requestMap();
});

afterEach(async () => {
  harness.__harnessFixtureOverride = undefined;
  harness.__harnessIndexGate = undefined;
  send({ type: 'graphService:scopeChanged', path: PROJECT, includedPaths: [] });
  await index(PROJECT);
  await requestMap();
});

describe('W-090: records of Nodes that no longer exist', () => {
  it('a function deleted and re-indexed loses its record; every other Node keeps its own', { timeout: 20_000 }, async () => {
    const { getNodeRecord, mergeNodeRecord } = await store();
    mergeNodeRecord('w2', { summary: SUMMARY });
    mergeNodeRecord('w1', { summary: SUMMARY });

    harness.__harnessFixtureOverride = graphWithout('w2');
    await index(PROJECT);
    await requestMap();

    assert.equal(getNodeRecord('w2'), undefined, 'the deleted function’s record is gone');
    assert.deepEqual(getNodeRecord('w1')?.summary, SUMMARY);
  });

  it('narrowing the scope keeps the records of the Nodes it hides', { timeout: 20_000 }, async () => {
    const { getNodeRecord, mergeNodeRecord } = await store();
    mergeNodeRecord('s1', { summary: SUMMARY });

    send({ type: 'graphService:scopeChanged', path: PROJECT, includedPaths: ['web'] });
    const reply = await requestMap();

    assert.equal((reply.nodes as { id: string }[]).some((node) => node.id === 's1'), false, 'the map no longer shows s1');
    assert.deepEqual(getNodeRecord('s1')?.summary, SUMMARY, 'but its summary is kept');
  });

  it('a map read while an index is still running prunes nothing; the first one after it does', { timeout: 20_000 }, async () => {
    const { getNodeRecord, mergeNodeRecord } = await store();
    mergeNodeRecord('x1', { summary: SUMMARY });
    harness.__harnessFixtureOverride = graphWithout('x1');

    let finish!: () => void;
    harness.__harnessIndexGate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await index(PROJECT, false);
    await requestMap();
    assert.deepEqual(getNodeRecord('x1')?.summary, SUMMARY, 'kept: the graph may be half-written');

    const from = posted.length;
    finish();
    await waitFor(
      () => posted.slice(from).find((message) => message.type === undefined && message.state === 'indexed'),
      'the index to finish',
    );
    await requestMap();
    assert.equal(getNodeRecord('x1'), undefined, 'gone once the finished graph confirms it');
  });

  it('an empty graph prunes nothing', { timeout: 20_000 }, async () => {
    const { getNodeRecord, mergeNodeRecord } = await store();
    mergeNodeRecord('w3', { summary: SUMMARY });

    harness.__harnessFixtureOverride = { ...structuredClone(SCOPED_MAP_FIXTURE), nodes: [], edges: [] };
    await index(PROJECT);
    await requestMap();

    assert.deepEqual(getNodeRecord('w3')?.summary, SUMMARY);
  });
});
