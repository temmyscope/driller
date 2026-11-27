/**
 * W-176: a cloud summary or judgment is a one-sentence answer under a small
 * `max_tokens` cap. `claude-sonnet-5` thinks (adaptively) on every request
 * that does not turn thinking off, and its thinking counts against
 * `max_tokens`. A request that leaves thinking on can spend the whole cap
 * thinking and come back with no text at all, and the Node shows "No summary".
 *
 * A local server stands in for the API (`ANTHROPIC_BASE_URL`) and answers the
 * way the model is documented to: unless the request says
 * `thinking: {type: 'disabled'}`, the reply is a thinking block that used up
 * `max_tokens`, with no text and `stop_reason: 'max_tokens'`. No network, no
 * key.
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

const NODE: CodeMapNode = {
  id: 'src/cart.ts::applyDiscount',
  name: 'applyDiscount',
  file: 'src/cart.ts',
  startLine: 1,
  endLine: 6,
  kind: 'Function',
  summaryStatus: 'pending',
  riskSignals: [],
} as CodeMapNode;

const ANSWER = 'Applies a percentage discount to the cart total, never below zero.';

let server: http.Server;
let project: string;
let previousBaseUrl: string | undefined;

/** What the stand-in model sends back for one request body. */
function reply(body: string): object {
  const request = JSON.parse(body) as { model: string; max_tokens: number; thinking?: { type?: string } };
  const base = { id: 'msg_test', type: 'message', role: 'assistant', model: request.model, stop_sequence: null };
  if (request.thinking?.type !== 'disabled') {
    return {
      ...base,
      content: [{ type: 'thinking', thinking: '', signature: 'sig' }],
      stop_reason: 'max_tokens',
      usage: { input_tokens: 40, output_tokens: request.max_tokens },
    };
  }
  return {
    ...base,
    content: [{ type: 'text', text: ANSWER }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 40, output_tokens: 18 },
  };
}

before(async () => {
  project = mkdtempSync(path.join(os.tmpdir(), 'driller-cloud-thinking-'));
  mkdirSync(path.join(project, 'src'), { recursive: true });
  writeFileSync(
    path.join(project, 'src', 'cart.ts'),
    [
      'export function applyDiscount(total: number, percent: number): number {',
      '  const discounted = total - (total * percent) / 100;',
      '  return Math.max(0, discounted);',
      '}',
      '',
      '',
    ].join('\n'),
  );
  server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(reply(body)));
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

for (const [what, create] of [
  ['summary', createCloudSummarizer],
  ['judgment', createCloudJudge],
] as const) {
  describe(`W-176: a cloud ${what} from a model that thinks unless told not to`, () => {
    it('comes back as the answer, not spent on thinking under the small token cap', async () => {
      const outcome = await create('sk-test-not-a-real-key')(NODE, project);
      assert.deepEqual(outcome, { kind: 'success', text: ANSWER });
    });
  });
}
