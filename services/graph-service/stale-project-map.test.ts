/**
 * W-006: `handleGetCodeMapRequest` posted its reply after the fetch `await`
 * without re-checking the open project. A project switch while that fetch ran
 * posted the old project's map — and main shares an in-flight whole-map
 * request with any later one, so the new project's request could be answered
 * with it. It also cached those Nodes and started generating over them as if
 * they were the new project's.
 *
 * Now the stale fetch is answered with an explicit error and nothing of it is
 * kept. Through the real `index.ts` (`scoped-code-map-harness.ts`), with the
 * fetch held open across the switch.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { getters, index, makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

const harness = globalThis as { __harnessFetchGate?: Promise<void>; __harnessFetchCount?: number };
const REPLY_TYPES = ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError'];
const FIRST = makeFixtureProject();
const SECOND = makeFixtureProject();

before(async () => {
  await startIndexTs(FIRST);
});
after(removeHarnessTempDirs);

describe('W-006: a map fetched for a project that is no longer open', () => {
  it('is answered with an explicit error, never posted as the map, and nothing of it is cached', { timeout: 20_000 }, async () => {
    let release!: () => void;
    harness.__harnessFetchGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchesBefore = harness.__harnessFetchCount ?? 0;
    const from = posted.length;
    try {
      send({ type: 'graphService:getCodeMap' });
      await waitFor(() => ((harness.__harnessFetchCount ?? 0) > fetchesBefore ? true : undefined), 'the first project’s fetch to start');

      // The user opens another project while that fetch runs.
      await index(SECOND);
    } finally {
      harness.__harnessFetchGate = undefined;
      release();
    }

    const reply = await waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'the stale fetch to be answered');
    assert.equal(reply.type, 'graphService:codeMapError', `the old project's map must never be posted: ${JSON.stringify(reply.type)}`);
    assert.match(String(reply.message), /project changed/i);
    assert.equal(reply.section, null, 'echoes the request, so main settles the request it belongs to');
    assert.equal(getters().getNodes(), undefined, 'the old project’s Nodes are not cached as the open project’s');
  });

  it('the open project’s own map is served as usual afterwards', { timeout: 20_000 }, async () => {
    const from = posted.length;
    send({ type: 'graphService:getCodeMap' });
    const reply = await waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
    assert.equal(reply.type, 'graphService:codeMap');
  });
});
