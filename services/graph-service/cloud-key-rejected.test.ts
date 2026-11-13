/**
 * W-037: an invalid or expired cloud key fails every Node with Anthropic's
 * `AuthenticationError`, and the run stops itself after the first — but
 * nothing ever told the renderer, so every Node read "Summary pending…"
 * forever (the "no key" notice needs the key to be absent). The Graph
 * Service now posts `graphService:cloudKeyRejected` for the project, once per
 * run, so the app can say the key was rejected.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`), with a cloud
 * summarizer / judge that answers as Anthropic does to a bad key.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

import Anthropic from '@anthropic-ai/sdk';

import { index, makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

type Outcome = { kind: 'success'; text: string };
type Step = (node: { id: string }) => Promise<Outcome>;
const harness = globalThis as { __harnessCloudSummarize?: Step; __harnessCloudJudge?: Step };

const KEY = 'sk-test-not-a-real-key';
const REPLY_TYPES = ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError'];

const rejectsKey: Step = async () => {
  throw new Anthropic.AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers());
};
const failsOtherwise: Step = async () => {
  throw new Error('Connection error.');
};
const succeeds: Step = async (node) => ({ kind: 'success', text: `summary of ${node.id}` });

const rejections = (from: number) => posted.slice(from).filter((message) => message.type === 'graphService:cloudKeyRejected');
const settle = (ms = 150): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Indexes a fresh project under Cloud with `step` as both summarizer and judge, and lets the run go. */
async function runWith(step: Step): Promise<{ project: string; from: number }> {
  harness.__harnessCloudSummarize = step;
  harness.__harnessCloudJudge = step;
  const project = makeFixtureProject();
  const from = posted.length;
  await index(project, true, { activeBackend: 'cloud', cloudApiKey: KEY });
  const before = posted.length;
  send({ type: 'graphService:getCodeMap' });
  await waitFor(() => posted.slice(before).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
  return { project, from };
}

before(async () => {
  await startIndexTs(makeFixtureProject(), { activeBackend: 'cloud', cloudApiKey: KEY });
});
afterEach(() => {
  harness.__harnessCloudSummarize = succeeds;
  harness.__harnessCloudJudge = succeeds;
});
after(async () => {
  await settle();
  harness.__harnessCloudSummarize = undefined;
  harness.__harnessCloudJudge = undefined;
  await removeHarnessTempDirs();
});

describe('W-037: a cloud key Anthropic rejects is reported', () => {
  it('posts cloudKeyRejected for the project — once for the run, however many Nodes fail', { timeout: 20_000 }, async () => {
    const { project, from } = await runWith(rejectsKey);
    await waitFor(() => (rejections(from).length > 0 ? true : undefined), 'the rejection to be posted');
    await settle();
    const posts = rejections(from);
    assert.equal(posts.length, 1, `once, not per Node: ${JSON.stringify(posts)}`);
    assert.equal(posts[0]!.path, project);
  });

  it('any other failure is not a rejected key', { timeout: 20_000 }, async () => {
    const { from } = await runWith(failsOtherwise);
    await settle(300);
    assert.deepEqual(rejections(from), []);
  });

  it('a working key: nothing', { timeout: 20_000 }, async () => {
    const { from } = await runWith(succeeds);
    await settle(300);
    assert.deepEqual(rejections(from), []);
  });
});
