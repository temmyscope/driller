/**
 * W-147: a Path Trace between two Nodes, through the real `index.ts`
 * (`scoped-code-map-harness.ts`): the renderer's IPC request carries a
 * `target`, an agent's `trace_path` call a `to`, and both get the same
 * result — only the Nodes on a call route from the first Node to the second.
 *
 * The fixture's calls include w1 -> s1 -> s2 and w1 -> w3; w3 calls nothing,
 * and s2 leads back round to w1 (s2 -> s3 -> u1 -> d1 -> w1).
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>;
let tracePath: Handler | undefined;
let schema: { safeParse: (input: unknown) => { success: boolean } } | undefined;

async function agentTrace(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  assert.ok(tracePath);
  return JSON.parse((await tracePath(args)).content[0]!.text) as Record<string, unknown>;
}

let nextRequestId = 9500;
async function ipcTrace(fields: Record<string, unknown>): Promise<Record<string, unknown>> {
  const requestId = (nextRequestId += 1);
  const from = posted.length;
  send({ type: 'graphService:pathTrace', requestId, projectPath: PROJECT, ...fields });
  const reply = await waitFor(
    () => posted.slice(from).find((message) => message.type === 'graphService:pathTraceResult' && message.requestId === requestId),
    'a pathTraceResult',
  );
  // As it crosses to the renderer: plain JSON (the agent's reply is parsed JSON too).
  return JSON.parse(JSON.stringify(reply.result)) as Record<string, unknown>;
}

after(removeHarnessTempDirs);

before(async () => {
  await startIndexTs(PROJECT);
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  await waitFor(() => posted.slice(from).find((message) => message.type === 'graphService:codeMap'), 'the map');
  const mcp = await import('./mcp-server');
  mcp.registerTracePathTool({
    registerTool: (_name: string, config: { inputSchema: typeof schema }, handler: Handler) => {
      tracePath = handler;
      schema = config.inputSchema;
    },
  } as unknown as Parameters<typeof mcp.registerTracePathTool>[0]);
});

describe('W-147: tracing from one Node to another, through the Graph Service', () => {
  it('the renderer’s trace with a target keeps only the route: w1 to s2 goes through s1, and leaves w3 out', async () => {
    const result = await ipcTrace({ query: 'w1', target: 's2' });
    assert.equal(result.status, 'found');
    assert.equal(result.target, 's2');
    const path = result.path as string[];
    assert.deepEqual(path, ['w1', 's1', 's2']);
  });

  it('an agent’s `to` gets the same answer as the renderer’s target', async () => {
    const agent = await agentTrace({ projectPath: PROJECT, query: 'w1', to: 's2' });
    assert.deepEqual(agent, await ipcTrace({ query: 'w1', target: 's2' }));
  });

  it('no route is said plainly, to both: w3 calls nothing, though s2 reaches w3 round the loop', async () => {
    const ipc = await ipcTrace({ query: 'w3', target: 's2' });
    assert.equal(ipc.status, 'no-route');
    assert.equal(ipc.reverse, true);
    // W-184 (1.22.0): the agent's ends also carry `displayName` (these are no methods: their name).
    const end = (node: unknown) => ({ ...(node as { name: string }), displayName: (node as { name: string }).name });
    assert.deepEqual(await agentTrace({ projectPath: PROJECT, query: 'w3', to: 's2' }), { ...ipc, from: end(ipc.from), to: end(ipc.to) });
  });

  it('without a target, the trace is the reachable tree it always was', async () => {
    const result = await ipcTrace({ query: 'w1' });
    assert.equal(result.status, 'found');
    assert.equal('target' in result, false);
    assert.ok((result.path as string[]).includes('w3'));
  });

  it('an empty `to` is invalid input for an agent; a non-string target is not a trace request at all', async () => {
    assert.ok(schema);
    assert.equal(schema.safeParse({ projectPath: PROJECT, query: 'w1', to: '' }).success, false);
    assert.equal(schema.safeParse({ projectPath: PROJECT, query: 'w1', to: 's2' }).success, true);
    const from = posted.length;
    send({ type: 'graphService:pathTrace', requestId: 9999, projectPath: PROJECT, query: 'w1', target: 42 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(posted.slice(from).some((message) => message.type === 'graphService:pathTraceResult'), false);
  });
});
