/**
 * GHSA-jm63-cq47-j5jp (MCP TypeScript SDK < 2.3.0): a stateless HTTP server
 * that shares one transport, or one server, across requests can deliver one
 * client's reply to another. Driller's Agent-Facing Query Surface did exactly
 * that, one transport for every request, so two agents querying at once
 * could each be handed the other's answer. Each request now gets its own
 * server and transport (`createMcpRequestHandler`).
 *
 * Driven with real SDK servers and real JSON-RPC requests; no port is bound.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { createMcpRequestHandler } from './mcp-http';

/** A server with one tool, `echo`, that answers `{said}` after `delayMs`. */
function echoServer(): McpServer {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  server.registerTool(
    'echo',
    { description: 'Echo, after a while', inputSchema: z.object({ said: z.string(), delayMs: z.number() }) },
    async ({ said, delayMs }) => {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return { content: [{ type: 'text', text: JSON.stringify({ said }) }] };
    },
  );
  return server;
}

/** A `tools/call` as an agent sends it. Each agent numbers its own requests, so two agents' first calls are both id 1. */
function toolCall(args: Record<string, unknown>, id = 1): Request {
  return new Request('http://127.0.0.1:39217/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', host: '127.0.0.1:39217' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'echo', arguments: args } }),
  });
}

async function saidIn(response: Response): Promise<string> {
  const text = await response.text();
  // A JSON body, or one server-sent event carrying it.
  const json = text.trimStart().startsWith('{') ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? '');
  const reply = JSON.parse(json) as { result?: { content: { text: string }[] }; error?: unknown };
  assert.ok(reply.result, `a tool result, got ${text}`);
  return (JSON.parse(reply.result.content[0]!.text) as { said: string }).said;
}

describe('the Agent-Facing Query Surface answers each agent with its own reply', () => {
  it('one agent’s call is answered', async () => {
    const handle = createMcpRequestHandler(echoServer);
    assert.equal(await saidIn(await handle(toolCall({ said: 'lookup_node w1', delayMs: 0 }))), 'lookup_node w1');
  });

  it('two agents calling at once — both on their first request, id 1 — each get their own answer', async () => {
    const handle = createMcpRequestHandler(echoServer);
    const [slow, fast] = await Promise.all([
      handle(toolCall({ said: 'agent A', delayMs: 60 })),
      handle(toolCall({ said: 'agent B', delayMs: 0 })),
    ]);
    assert.deepEqual([await saidIn(slow), await saidIn(fast)], ['agent A', 'agent B']);
  });

  it('every request is served by a server of its own', async () => {
    let built = 0;
    const handle = createMcpRequestHandler(() => {
      built += 1;
      return echoServer();
    });
    await Promise.all([handle(toolCall({ said: 'a', delayMs: 0 })), handle(toolCall({ said: 'b', delayMs: 0 }))]);
    assert.equal(built, 2);
  });
});

describe('W-070: a request whose server cannot be built is answered, not dropped', () => {
  it('the agent gets a JSON-RPC internal error naming the failure, as HTTP 500', async () => {
    const handle = createMcpRequestHandler(() => {
      throw new Error('tool registry broke');
    });
    const response = await handle(toolCall({ said: 'x', delayMs: 0 }));
    assert.equal(response.status, 500);
    const body = (await response.json()) as { jsonrpc: string; id: unknown; error: { code: number; message: string } };
    assert.equal(body.jsonrpc, '2.0');
    assert.equal(body.id, null);
    assert.equal(body.error.code, -32603);
    assert.match(body.error.message, /tool registry broke/);
  });

  it('a later request is served normally', async () => {
    let calls = 0;
    const handle = createMcpRequestHandler(() => {
      calls += 1;
      if (calls === 1) throw new Error('once');
      return echoServer();
    });
    assert.equal((await handle(toolCall({ said: 'x', delayMs: 0 }))).status, 500);
    assert.equal(await saidIn(await handle(toolCall({ said: 'recovered', delayMs: 0 }))), 'recovered');
  });
});

/**
 * W-072: the listener accepted any number of requests at once. Each one
 * builds a server and runs a tool against the cached map, so a runaway local
 * client could pile up unbounded work in the Graph Service. Requests beyond
 * a cap on those in flight are now turned away at once, with a reply that
 * says so and when to retry, rather than queued or dropped.
 */
describe('W-072: a cap on requests in flight', () => {
  it('a request over the cap is answered 429 with a JSON-RPC error and Retry-After; the ones in flight are unharmed', async () => {
    const handle = createMcpRequestHandler(echoServer, { maxInFlight: 2 });
    const first = handle(toolCall({ said: 'agent A', delayMs: 40 }));
    const second = handle(toolCall({ said: 'agent B', delayMs: 40 }));
    const third = await handle(toolCall({ said: 'agent C', delayMs: 0 }));

    assert.equal(third.status, 429);
    assert.equal(third.headers.get('retry-after'), '1');
    const body = (await third.json()) as { jsonrpc: string; error: { code: number; message: string } };
    assert.equal(body.jsonrpc, '2.0');
    assert.match(body.error.message, /already answering 2 agent requests/);
    assert.deepEqual([await saidIn(await first), await saidIn(await second)], ['agent A', 'agent B']);
  });

  it('once those finish, the next request is served', async () => {
    const handle = createMcpRequestHandler(echoServer, { maxInFlight: 1 });
    await handle(toolCall({ said: 'first', delayMs: 5 }));
    assert.equal(await saidIn(await handle(toolCall({ said: 'next', delayMs: 0 }))), 'next');
  });

  it('a request that failed frees its place too', async () => {
    let calls = 0;
    const handle = createMcpRequestHandler(
      () => {
        calls += 1;
        if (calls === 1) throw new Error('tool registry broke');
        return echoServer();
      },
      { maxInFlight: 1 },
    );
    assert.equal((await handle(toolCall({ said: 'x', delayMs: 0 }))).status, 500);
    assert.equal(await saidIn(await handle(toolCall({ said: 'after', delayMs: 0 }))), 'after');
  });

  it('by default, 16 agents can be answered at once', async () => {
    const handle = createMcpRequestHandler(echoServer);
    const replies = await Promise.all(Array.from({ length: 16 }, (_, i) => handle(toolCall({ said: `agent ${i}`, delayMs: 20 }))));
    assert.ok(replies.every((reply) => reply.status === 200));
    assert.equal((await Promise.all([...Array.from({ length: 16 }, (_, i) => handle(toolCall({ said: `${i}`, delayMs: 20 }))), handle(toolCall({ said: 'one too many', delayMs: 0 }))])).at(-1)!.status, 429);
  });
});
