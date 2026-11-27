/**
 * W-036: widening the indexing scope while summaries and judgments are still
 * being generated. The scope save's refetch brings new Nodes onto the map,
 * but the run already going only covers the Nodes it started with, and a
 * second kick for the same index is a no-op. The new Nodes must still be
 * generated once that run ends, not left pending until some later fetch.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`), with the local
 * model ready and the per-Node summarize / judge steps replaced
 * (`__harnessSummarize` / `__harnessJudge`).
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
/** Where the first run holds, so the scope can be widened while it is going. */
const HELD = 'w1';
const calls = { summarize: new Set<string>(), judge: new Set<string>() };
let release!: () => void;
const held = new Promise<void>((resolve) => {
  release = resolve;
});

const step =
  (kind: 'summarize' | 'judge'): Step =>
  async (node) => {
    calls[kind].add(node.id);
    if (node.id === HELD) {
      await held;
    }
    return { kind: 'success', text: `${kind} of ${node.id}` };
  };

harness.__harnessModel = () => Promise.resolve({ model: 'fixture.gguf', path: path.join(PROJECT, 'fixture.gguf'), tier: 'primary' });
harness.__harnessSummarize = step('summarize');
harness.__harnessJudge = step('judge');

let indexModule: typeof import('./index') | undefined;
const REPLY_TYPES = ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError'];

async function requestMap(): Promise<Posted> {
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  return waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
}

after(async () => {
  release();
  harness.__harnessSummarize = undefined;
  harness.__harnessJudge = undefined;
  harness.__harnessModel = undefined;
  await removeHarnessTempDirs();
});

before(async () => {
  indexModule = await startIndexTs(PROJECT);
  send({ type: 'graphService:scopeChanged', path: PROJECT, includedPaths: ['web'] });
  assert.equal((await requestMap()).type, 'graphService:codeMap');
  // Summaries and judgments share one queue that runs one generation at a
  // time, so holding w1's summary holds both runs.
  await waitFor(() => (calls.summarize.has(HELD) ? true : undefined), 'the summary run to reach w1');
});

describe('W-036: widening the scope while generation is running', () => {
  it('generates the newly included Nodes once the running pass finishes', { timeout: 30_000 }, async () => {
    assert.ok(indexModule);
    const module = indexModule;
    const { getNodeRecord } = await import('./node-record-store');

    send({ type: 'graphService:scopeChanged', path: PROJECT, includedPaths: ['web', 'api'] });
    const widened = await requestMap();
    assert.ok(
      (widened.nodes as { id: string }[]).some((node) => node.id === 's1'),
      'the widened map shows api/server.ts',
    );
    assert.equal(calls.summarize.has('s1'), false, 'the run going when the scope widened does not reach s1');

    release();
    // W-046: the two runs take turns Node by Node, so s1's judgment can land
    // before s3's summary — wait for every record asserted below, not s1's alone.
    await waitFor(
      () => (getNodeRecord('s1')?.summary && getNodeRecord('s1')?.llmJudgment && getNodeRecord('s3')?.summary ? true : undefined),
      's1 to be summarized and judged, and s3 summarized',
    );
    assert.equal(getNodeRecord('s1')?.summary?.text, 'summarize of s1');
    assert.equal(getNodeRecord('s3')?.summary?.text, 'summarize of s3');
    assert.equal(getNodeRecord('s1')?.llmJudgment?.text, 'judge of s1');

    await waitFor(() => {
      const active = module.peekActiveGenerationRunsForTests();
      return active.summary || active.judgment ? undefined : true;
    }, 'generation to go idle');
  });
});
