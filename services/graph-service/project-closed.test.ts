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
import { after, afterEach, before, describe, it } from 'node:test';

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

/** The project the most recent scenario opened, closed again in `after`. */
let lastOpened: string | null = null;

async function openWithGenerationInFlight(project: string): Promise<void> {
  lastOpened = project;
  holdFirstSummary();
  await index(project, true, { activeBackend: 'cloud', cloudApiKey: KEY });
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  await waitFor(() => posted.slice(from).find((message) => REPLY_TYPES.includes(message.type ?? '')), 'a Code Map reply');
  await waitFor(() => (release !== null ? true : undefined), 'the first summary request to be in flight');
}

// A held request left unreleased by a failing scenario would wedge the
// shared queue (concurrency 1) for every scenario after it.
afterEach(() => {
  release?.();
});

after(async () => {
  // The last scenario leaves its run live; closing it stops generation, so
  // no record is written into the userData dir after it has been removed.
  if (lastOpened !== null) {
    send({ type: 'graphService:projectClosed', path: lastOpened });
  }
  release?.();
  await settle();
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

/**
 * W-027: the request in flight is cut when its run is superseded.
 *
 * Queued Nodes already stop at their own `isSuperseded()` check, so before
 * this the exposure was exactly one request — the one in flight — finishing
 * on the key the user had just removed or replaced. index.ts now hands each
 * run's cloud summarizer and judge an abort signal and aborts it at every
 * point the generation is bumped. Read through the harness's record of the
 * factory calls; `cloud-abort.test.ts` shows what an aborted signal does to
 * the real request.
 */
describe('W-027: superseding a run aborts the signal its cloud calls were given', () => {
  const factoryCalls = (): { name: string; args: unknown[] }[] =>
    (globalThis as { __harnessFactoryCalls?: { name: string; args: unknown[] }[] }).__harnessFactoryCalls ?? [];

  /** The abort signal the most recent cloud summarizer was created with. */
  function summarizerSignal(): AbortSignal {
    const call = factoryCalls()
      .filter((entry) => entry.name === 'createCloudSummarizer')
      .at(-1);
    assert.ok(call, 'a cloud summarizer was created for the run');
    const signal = call.args[1];
    assert.ok(signal instanceof AbortSignal, 'index.ts hands the summarizer the run’s abort signal');
    return signal;
  }

  for (const [what, supersede] of [
    ['the key is removed', () => send({ type: 'graphService:backendSwitched', activeBackend: 'cloud' })],
    ['the key is replaced', () => send({ type: 'graphService:backendSwitched', activeBackend: 'cloud', cloudApiKey: 'sk-test-another-key' })],
    ['the backend is switched to Local', () => send({ type: 'graphService:backendSwitched', activeBackend: 'local' })],
  ] as const) {
    it(`when ${what}`, { timeout: 20_000 }, async () => {
      await openWithGenerationInFlight(makeFixtureProject());
      const signal = summarizerSignal();
      assert.equal(signal.aborted, false, 'live while its run is the current one');

      supersede();
      await settle(20);

      assert.equal(signal.aborted, true);
      release?.();
    });
  }

  it('when the project is closed', { timeout: 20_000 }, async () => {
    const PROJECT = makeFixtureProject();
    await openWithGenerationInFlight(PROJECT);
    const signal = summarizerSignal();

    send({ type: 'graphService:projectClosed', path: PROJECT });
    await settle(20);

    assert.equal(signal.aborted, true);
    release?.();
  });

  it('when another index starts, and the run that follows gets a signal of its own', { timeout: 20_000 }, async () => {
    await openWithGenerationInFlight(makeFixtureProject());
    const first = summarizerSignal();
    const releaseFirst = release;

    // The held request here is a test double that ignores the signal, so it
    // has to be let go by hand once its run is superseded — the real request
    // is rejected by the abort itself (`cloud-abort.test.ts`), which is what
    // frees the queue for the run that follows.
    const reopened = openWithGenerationInFlight(makeFixtureProject());
    await waitFor(() => (first.aborted ? true : undefined), 'the superseded run to be cut');
    releaseFirst?.();
    await reopened;
    const second = summarizerSignal();

    assert.equal(first.aborted, true, 'the superseded run is cut');
    assert.notEqual(second, first);
    assert.equal(second.aborted, false, 'the new run is not born aborted');
    release?.();
  });
});
