/**
 * W-121: the hardware advisory is posted at most once per reason per
 * project session ("no repeat spam"). Restarting generation over the same
 * map — a refetch, a section switch — is the same session and posts nothing
 * new; a re-index starts a fresh session, where a still-struggling machine
 * is told again.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`): the local model
 * loads (`__harnessModel`) and every summary times out (`__harnessSummarize`).
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { index, makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor, type Posted } from './scoped-code-map-harness';

const harness = globalThis as {
  __harnessModel?: () => Promise<unknown>;
  __harnessSummarize?: (node: { id: string }) => Promise<unknown>;
  __harnessJudge?: (node: { id: string }) => Promise<unknown>;
};

const PROJECT = makeFixtureProject();
harness.__harnessModel = () => Promise.resolve({ model: 'fixture.gguf', path: path.join(PROJECT, 'fixture.gguf'), tier: 'primary' });
harness.__harnessSummarize = async () => ({ kind: 'degenerate', reason: 'timeout' });
harness.__harnessJudge = async () => ({ kind: 'degenerate', reason: 'timeout' });

const REPLY_TYPES = ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError'];
const advisories = (): Posted[] => posted.filter((message) => message.type === 'graphService:hardwareAdvisory');

async function requestMap(): Promise<void> {
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  await waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
}

after(async () => {
  harness.__harnessModel = undefined;
  harness.__harnessSummarize = undefined;
  harness.__harnessJudge = undefined;
  await removeHarnessTempDirs();
});

before(async () => {
  await startIndexTs(PROJECT);
  send({ type: 'graphService:scopeChanged', path: PROJECT, includedPaths: ['web', 'api'] });
  await requestMap();
});

describe('W-121: one hardware advisory per reason per project session', () => {
  it('a run where every summary times out posts the advisory, naming degenerate results', { timeout: 20_000 }, async () => {
    await waitFor(() => (advisories().length > 0 ? true : undefined), 'the advisory');
    assert.deepEqual(
      advisories().map((message) => (message as { reason?: string }).reason),
      ['degenerate-results'],
    );
  });

  it('generation restarted over the same map, timing out again, posts nothing new', { timeout: 20_000 }, async () => {
    const before = advisories().length;
    // A forced refetch re-reads the map and restarts generation: same session.
    const from = posted.length;
    send({ type: 'graphService:getCodeMap', force: true });
    await waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'the refetch');
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(advisories().length, before);
  });

  it('a re-index is a fresh session: the machine still struggling is told again', { timeout: 20_000 }, async () => {
    const before = advisories().length;
    await index(PROJECT);
    await requestMap();
    await waitFor(() => (advisories().length > before ? true : undefined), 'the advisory in the new session');
    assert.equal(advisories().length, before + 1);
  });
});
