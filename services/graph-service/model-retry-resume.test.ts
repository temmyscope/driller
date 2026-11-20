/**
 * W-159 (1): the local model fails to load with a map already open, the user
 * presses Retry, and the model loads. Summaries AND AI judgments must then
 * resume for the Nodes still pending — not only summaries, and not only after
 * a refetch.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`): the model
 * download is the harness's `__harnessModel` (rejects the first time,
 * resolves the second), and the per-Node summarize / judge steps are
 * `__harnessSummarize` / `__harnessJudge`. No real model is downloaded.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor, type Posted } from './scoped-code-map-harness';

type Step = (node: { id: string }) => Promise<{ kind: 'success'; text: string }>;
const harness = globalThis as {
  __harnessModel?: () => Promise<unknown>;
  __harnessSummarize?: Step;
  __harnessJudge?: Step;
};

const PROJECT = makeFixtureProject();
const summarized = new Set<string>();
const judged = new Set<string>();
let attempts = 0;

harness.__harnessModel = () => {
  attempts += 1;
  return attempts === 1
    ? Promise.reject(new Error('the download failed (test)'))
    : Promise.resolve({ model: 'fixture.gguf', path: path.join(PROJECT, 'fixture.gguf'), tier: 'primary' });
};
harness.__harnessSummarize = async (node) => {
  summarized.add(node.id);
  return { kind: 'success', text: `summary of ${node.id}` };
};
harness.__harnessJudge = async (node) => {
  judged.add(node.id);
  return { kind: 'success', text: `judgment of ${node.id}` };
};

const REPLY_TYPES = ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError'];

async function requestMap(): Promise<Posted> {
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  return waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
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
  assert.equal((await requestMap()).type, 'graphService:codeMap');
  await waitFor(
    () => posted.find((message) => message.type === 'graphService:modelStatus' && (message as { state?: string }).state === 'error'),
    'the model to fail',
  );
});

describe('W-159: a model Retry that succeeds resumes generation', () => {
  it('generates the pending Nodes’ summaries and judgments, with no refetch of the map', { timeout: 20_000 }, async () => {
    assert.equal(summarized.size + judged.size, 0, 'nothing generated while the model was down');
    const fetchesBefore = posted.filter((message) => message.type === 'graphService:codeMap').length;

    send({ type: 'graphService:retryModel' });

    const { getNodeRecord } = await import('./node-record-store');
    await waitFor(() => (getNodeRecord('w1')?.summary && getNodeRecord('w1')?.llmJudgment ? true : undefined), 'w1 to be summarized and judged');
    assert.equal(getNodeRecord('w1')?.summary?.text, 'summary of w1');
    assert.equal(getNodeRecord('w1')?.llmJudgment?.text, 'judgment of w1');
    await waitFor(() => (getNodeRecord('s1')?.summary && getNodeRecord('s1')?.llmJudgment ? true : undefined), 's1 to be summarized and judged too');
    assert.equal(
      posted.filter((message) => message.type === 'graphService:codeMap').length,
      fetchesBefore,
      'resumed over the map already open, not a refetch',
    );
  });
});
