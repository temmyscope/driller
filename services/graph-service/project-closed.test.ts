/**
 * W-032: closing a project stops the Graph Service generating for it.
 *
 * Close used to be renderer-only. The Graph Service never heard about it, so
 * a summary or judgment run in flight carried on through every remaining
 * Node of a project nobody had open — under Cloud that is one paid request
 * per Node, continuing until the whole map was summarized. This drives the
 * real `index.ts` (`scoped-code-map-harness.ts`) with a cloud summarizer the
 * test can hold, which is the only way to stand inside that window.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { index, makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

type Outcome = { kind: 'success'; text: string };
type Step = (node: { id: string }) => Promise<Outcome>;
const harness = globalThis as { __harnessCloudSummarize?: Step; __harnessCloudJudge?: Step };

// A fresh project per scenario: summaries persist per project, so a project
// a previous scenario finished summarizing would have no Node left pending.
const BOOT = makeFixtureProject();
const OTHER = makeFixtureProject();
const KEY = 'sk-test-not-a-real-key';
const REPLY_TYPES = ['graphService:codeMap', 'graphService:codeMapUnknownSection', 'graphService:codeMapError'];

let summarized: string[] = [];
let release: (() => void) | null = null;
/** Holds the FIRST summary request open; every later one answers at once. */
function holdFirstSummary(): void {
  summarized = [];
  release = null;
  harness.__harnessCloudSummarize = (node) => {
    summarized.push(node.id);
    if (summarized.length === 1) {
      return new Promise<Outcome>((resolve) => {
        release = () => resolve({ kind: 'success', text: `summary of ${node.id}` });
      });
    }
    return Promise.resolve({ kind: 'success', text: `summary of ${node.id}` });
  };
  harness.__harnessCloudJudge = async (node) => ({ kind: 'success', text: `judgment of ${node.id}` });
}

const settle = (ms = 80): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function openWithGenerationInFlight(project: string): Promise<void> {
  holdFirstSummary();
  await index(project, true, { activeBackend: 'cloud', cloudApiKey: KEY });
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  await waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
  await waitFor(() => (release !== null ? true : undefined), 'the first summary request to be in flight');
}

after(async () => {
  harness.__harnessCloudSummarize = undefined;
  harness.__harnessCloudJudge = undefined;
  await removeHarnessTempDirs();
});

before(async () => {
  await startIndexTs(BOOT, { activeBackend: 'cloud', cloudApiKey: KEY });
});

describe('W-032: closing a project stops generation for it', () => {
  it('without a close, the run carries on through the rest of the map (the baseline this fixes)', { timeout: 20_000 }, async () => {
    const PROJECT = makeFixtureProject();
    await openWithGenerationInFlight(PROJECT);
    release?.();
    await waitFor(() => (summarized.length > 1 ? true : undefined), 'the run to move on to a second Node');
  });

  it('after a close, the request already in flight finishes and no further Node is summarized', { timeout: 20_000 }, async () => {
    const PROJECT = makeFixtureProject();
    await openWithGenerationInFlight(PROJECT);
    assert.equal(summarized.length, 1, 'one request in flight, the rest queued behind it');

    send({ type: 'graphService:projectClosed', path: PROJECT });
    release?.();
    await settle();

    assert.equal(summarized.length, 1, `a closed project must not be summarized further, got ${summarized.join(', ')}`);
  });

  it('a close naming some other project changes nothing for the one that is open', { timeout: 20_000 }, async () => {
    const PROJECT = makeFixtureProject();
    await openWithGenerationInFlight(PROJECT);

    send({ type: 'graphService:projectClosed', path: OTHER });
    release?.();

    await waitFor(() => (summarized.length > 1 ? true : undefined), 'the open project to keep generating');
  });

  it('reopening the project generates again', { timeout: 20_000 }, async () => {
    const PROJECT = makeFixtureProject();
    await openWithGenerationInFlight(PROJECT);
    send({ type: 'graphService:projectClosed', path: PROJECT });
    release?.();
    await settle();
    const afterClose = summarized.length;

    await openWithGenerationInFlight(PROJECT);
    release?.();
    await waitFor(() => (summarized.length > 1 ? true : undefined), 'the reopened project to generate');
    assert.equal(afterClose, 1);
  });
});
