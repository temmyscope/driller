/**
 * W-027: a cloud request already in flight is cut when its run is superseded.
 *
 * Removing or replacing the cloud key bumps the generation, and every queued
 * Node already stops at its own `isSuperseded()` check — but the one request
 * in flight used to run to completion, on the key the user had just removed.
 * These drive the REAL generators and the real SDK against a local HTTP
 * server that never answers, so what is asserted is the connection actually
 * closing, not a flag being set. Nothing leaves the machine: the SDK is
 * pointed at 127.0.0.1 through `ANTHROPIC_BASE_URL`.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import Anthropic from '@anthropic-ai/sdk';
import type { CodeMapNode } from '@driller/ipc-contracts';

import { createCloudSummarizer } from './cloud-summary-generator';
import { createCloudJudge } from './judgment-generator';

const KEY = 'sk-test-not-a-real-key';
const NODE: CodeMapNode = {
  id: 'src/entry.ts::handleRequest',
  name: 'handleRequest',
  file: 'src/entry.ts',
  startLine: 1,
  endLine: 3,
  kind: 'Function',
  summaryStatus: 'pending',
  riskSignals: [],
} as CodeMapNode;

let server: http.Server;
let project: string;
let previousBaseUrl: string | undefined;
/** Requests the server has received, and how many of them the client has since closed. */
let received = 0;
let closedByClient = 0;

const until = async (condition: () => boolean, what: string): Promise<void> => {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

before(async () => {
  project = mkdtempSync(path.join(os.tmpdir(), 'driller-cloud-abort-'));
  mkdirSync(path.join(project, 'src'), { recursive: true });
  writeFileSync(path.join(project, 'src', 'entry.ts'), 'export function handleRequest() {\n  return 1;\n}\n', 'utf8');
  // Accepts a request and never answers it: the stuck call.
  server = http.createServer((request) => {
    received += 1;
    request.on('close', () => {
      closedByClient += 1;
    });
    request.resume();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  previousBaseUrl = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (previousBaseUrl === undefined) {
    delete process.env.ANTHROPIC_BASE_URL;
  } else {
    process.env.ANTHROPIC_BASE_URL = previousBaseUrl;
  }
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(project, { recursive: true, force: true });
});

beforeEach(() => {
  received = 0;
  closedByClient = 0;
});

for (const [what, create] of [
  ['summary', createCloudSummarizer],
  ['judgment', createCloudJudge],
] as const) {
  describe(`W-027: an in-flight cloud ${what} request is cut on abort`, () => {
    it('closes the connection, rejects as an abort, and is not retried', async () => {
      const run = new AbortController();
      const step = create(KEY, run.signal);
      const pending = step(NODE, project);
      const settled = pending.then(
        () => 'resolved',
        (error: unknown) => error,
      );
      await until(() => received === 1, 'the request to reach the server');

      run.abort();

      // Bounded, so a request that is NOT cut fails here in a second instead
      // of hanging until the generator's own multi-minute timeout.
      const outcome = await Promise.race([
        settled,
        new Promise<string>((resolve) => setTimeout(() => resolve('still in flight after the abort'), 1_000)),
      ]);
      assert.ok(outcome instanceof Anthropic.APIUserAbortError, `expected an abort, got ${String(outcome)}`);
      await until(() => closedByClient === 1, 'the connection to close');
      // The SDK retries timeouts and 5xx; an abort must not be one of them.
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(received, 1, 'an aborted request is never retried');
    });

    it('sends nothing at all when the run was superseded before its turn came', async () => {
      const run = new AbortController();
      run.abort();
      const step = create(KEY, run.signal);

      const outcome = await Promise.race([
        step(NODE, project).then(
          () => 'resolved',
          (error: unknown) => error,
        ),
        new Promise<string>((resolve) => setTimeout(() => resolve('a request went out'), 1_000)),
      ]);
      assert.ok(outcome instanceof Anthropic.APIUserAbortError, `expected an abort, got ${String(outcome)}`);
      assert.equal(received, 0);
    });
  });
}

/**
 * W-027: cutting a request must not read as a failure. The abort rejects the
 * step, and the generators log every rejected step as "generation failed" —
 * so every superseded run would have ended with an error line about a
 * request driller itself chose to cancel.
 */
describe('W-027: a request cut because its run was superseded is not logged as a failure', () => {
  /** Runs `body` with `console.error` captured, returning what was logged. */
  async function errorsDuring(body: () => Promise<void>): Promise<string[]> {
    const original = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    };
    try {
      await body();
    } finally {
      console.error = original;
    }
    return logged;
  }

  /** A step that is "in flight" until the run is superseded, then rejects as the SDK's abort does. */
  function cutOnSupersede(run: { superseded: boolean }) {
    return async (): Promise<never> => {
      run.superseded = true;
      throw new Anthropic.APIUserAbortError();
    };
  }

  it('summaries: silent when superseded, still reported when the run is current', async () => {
    const run = { superseded: false };
    const { generateSummaries } = await import('./summary-generator');
    const base = {
      projectRoot: project,
      nodes: [NODE],
      coverageGapFiles: new Set<string>(),
      modelName: 'test-model',
      onProgress: () => {},
    };

    const quiet = await errorsDuring(() =>
      generateSummaries({ ...base, summarize: cutOnSupersede(run), isSuperseded: () => run.superseded }),
    );
    assert.deepEqual(quiet, [], 'a cancelled request is not a failed summary');

    const loud = await errorsDuring(() =>
      generateSummaries({
        ...base,
        summarize: async () => {
          throw new Error('the API said no');
        },
        isSuperseded: () => false,
      }),
    );
    assert.equal(loud.length, 1, 'a real failure in a current run is still reported');
    assert.match(loud[0]!, /summary generation failed for .*the API said no/);
  });

  it('judgments: silent when superseded, still reported when the run is current', async () => {
    const run = { superseded: false };
    const { generateJudgments } = await import('./judgment-generator');
    const base = {
      projectRoot: project,
      nodes: [NODE],
      coverageGapFiles: new Set<string>(),
      modelName: 'test-model',
      onProgress: () => {},
    };

    const quiet = await errorsDuring(() =>
      generateJudgments({ ...base, judge: cutOnSupersede(run), isSuperseded: () => run.superseded }),
    );
    assert.deepEqual(quiet, [], 'a cancelled request is not a failed judgment');

    const loud = await errorsDuring(() =>
      generateJudgments({
        ...base,
        judge: async () => {
          throw new Error('the API said no');
        },
        isSuperseded: () => false,
      }),
    );
    assert.equal(loud.length, 1, 'a real failure in a current run is still reported');
    assert.match(loud[0]!, /judgment generation failed for .*the API said no/);
  });
});
