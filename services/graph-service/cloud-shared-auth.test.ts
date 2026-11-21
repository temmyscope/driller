/**
 * W-044: on a revoked key, the cloud summarizer and the cloud judge each
 * built their own client and their own "authentication failed" flag, so
 * after the summarizer was refused, the judge still sent its own doomed,
 * paid-for request. Within one run they now share the flag: once either is
 * refused, the other sends nothing.
 *
 * A local server stands in for the API and answers every request 401.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { createCloudRunAuth, createCloudSummarizer } from './cloud-summary-generator';
import { createCloudJudge } from './judgment-generator';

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
let requests = 0;

before(async () => {
  project = mkdtempSync(path.join(os.tmpdir(), 'driller-cloud-auth-'));
  mkdirSync(path.join(project, 'src'), { recursive: true });
  writeFileSync(path.join(project, 'src', 'entry.ts'), 'export function handleRequest() {\n  return 1;\n}\n');
  server = http.createServer((request, response) => {
    requests += 1;
    request.resume();
    response.writeHead(401, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  previousBaseUrl = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (previousBaseUrl === undefined) delete process.env.ANTHROPIC_BASE_URL;
  else process.env.ANTHROPIC_BASE_URL = previousBaseUrl;
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(project, { recursive: true, force: true });
});

describe('W-044: one run, one verdict on the key', () => {
  it('after the summarizer is refused, the judge in the same run sends nothing', async () => {
    const auth = createCloudRunAuth();
    const summarize = createCloudSummarizer('sk-revoked', undefined, auth);
    const judge = createCloudJudge('sk-revoked', undefined, auth);
    requests = 0;
    await assert.rejects(summarize(NODE, project));
    assert.equal(requests, 1, 'the summarizer asked once');
    await assert.rejects(judge(NODE, project), /already failed authentication/);
    assert.equal(requests, 1, 'the judge did not ask again');
  });

  it('a new run starts with no verdict: it asks again', async () => {
    requests = 0;
    await assert.rejects(createCloudJudge('sk-revoked', undefined, createCloudRunAuth())(NODE, project));
    assert.equal(requests, 1);
  });
});
