/**
 * W-056: what a cloud request sends for one Node is bounded. A huge Node (a
 * generated table, a vendored blob) is cut to the same source cap the local
 * model uses, so a single Node can neither blow the request size nor spend a
 * paid call on tens of thousands of characters.
 *
 * A local server stands in for the API (`ANTHROPIC_BASE_URL`) and records
 * what each request carried; no network, no key.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { createCloudSummarizer } from './cloud-summary-generator';
import { createCloudJudge } from './judgment-generator';

const LINES = 4_000;
const NODE: CodeMapNode = {
  id: 'src/table.ts::lookup',
  name: 'lookup',
  file: 'src/table.ts',
  startLine: 1,
  endLine: LINES,
  kind: 'Function',
  summaryStatus: 'pending',
  riskSignals: [],
} as CodeMapNode;

let server: http.Server;
let project: string;
let previousBaseUrl: string | undefined;
const bodies: string[] = [];

before(async () => {
  project = mkdtempSync(path.join(os.tmpdir(), 'driller-cloud-bound-'));
  mkdirSync(path.join(project, 'src'), { recursive: true });
  // About 100,000 characters in one function.
  writeFileSync(path.join(project, 'src', 'table.ts'), Array.from({ length: LINES }, (_, i) => `  row${i}: 'value number ${i}',`).join('\n'));
  server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    request.on('end', () => {
      bodies.push(body);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          model: 'test',
          content: [{ type: 'text', text: 'Looks up a row.' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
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

/** The characters of user content one recorded request carried. */
function contentChars(body: string): number {
  const request = JSON.parse(body) as { messages: { content: string | { text?: string }[] }[] };
  return request.messages
    .map((message) => (typeof message.content === 'string' ? message.content : message.content.map((part) => part.text ?? '').join('')))
    .join('').length;
}

for (const [what, create] of [
  ['summary', createCloudSummarizer],
  ['judgment', createCloudJudge],
] as const) {
  describe(`W-056: a cloud ${what} request for a huge Node`, () => {
    it('sends a bounded slice of the source, saying it was cut — not all of it', async () => {
      const from = bodies.length;
      await create('sk-test-not-a-real-key')(NODE, project);
      assert.equal(bodies.length, from + 1, 'one request');
      const sent = contentChars(bodies[from]!);
      assert.ok(sent < 10_000, `${sent} characters sent for a ~100,000-character Node`);
      assert.match(bodies[from]!, /truncat/i, 'the request says the source was cut');
    });
  });
}
