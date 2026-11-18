/**
 * W-068: `trace_path` was the one agent tool that never said which project
 * it meant. It traced whatever project was open at the time, so an agent
 * whose project was swapped out between two calls got the other project's
 * call tree back as if it were its own. Every project-scoped tool now names
 * its project, and a mismatch is an explicit error — the same rule
 * `expand_blast_radius`, `compute_diff_scope` and `get_coverage_summary`
 * already keep. The renderer's IPC trace carries the project too: main
 * stamps the one it has open.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`) and the real
 * registered `trace_path` handler.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { before, after, describe, it } from 'node:test';

import { makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
const ELSEWHERE = path.join(path.dirname(PROJECT), 'another-checkout');

type ToolResult = { content: { type: string; text: string }[] };
interface Registered {
  config: { inputSchema: { safeParse: (input: unknown) => { success: boolean } } };
  handler: (args: Record<string, unknown>) => Promise<ToolResult>;
}

async function tracePathTool(): Promise<Registered> {
  const mcp = await import('./mcp-server');
  let registered: Registered | undefined;
  mcp.registerTracePathTool({
    registerTool: (name: string, config: Registered['config'], handler: Registered['handler']) => {
      assert.equal(name, 'trace_path');
      registered = { config, handler };
    },
  } as unknown as Parameters<typeof mcp.registerTracePathTool>[0]);
  assert.ok(registered);
  return registered;
}

async function agentTrace(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await (await tracePathTool()).handler(args);
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>;
}

let nextRequestId = 9000;
async function ipcTrace(fields: Record<string, unknown>): Promise<unknown> {
  const requestId = (nextRequestId += 1);
  const from = posted.length;
  send({ type: 'graphService:pathTrace', requestId, ...fields });
  const reply = await waitFor(
    () => posted.slice(from).find((message) => message.type === 'graphService:pathTraceResult' && message.requestId === requestId),
    'a pathTraceResult',
  );
  return reply.result;
}

after(removeHarnessTempDirs);

before(async () => {
  await startIndexTs(PROJECT);
  const from = posted.length;
  send({ type: 'graphService:getCodeMap' });
  await waitFor(() => posted.slice(from).find((message) => message.type === 'graphService:codeMap'), 'the map');
});

describe('W-068: a trace names the project it is for', () => {
  it('an agent tracing a project that is not the open one gets an explicit error, not the open project’s tree', async () => {
    assert.deepEqual(await agentTrace({ projectPath: ELSEWHERE, query: 'w1' }), {
      status: 'error',
      message: 'The requested project is not the currently active project.',
    });
  });

  it('the open project is traced however it is spelled', async () => {
    assert.equal((await agentTrace({ projectPath: `${PROJECT}${path.sep}`, query: 'w1' })).status, 'found');
  });

  it('the tool does not accept a call that leaves the project out', async () => {
    const { config } = await tracePathTool();
    assert.equal(config.inputSchema.safeParse({ query: 'w1' }).success, false);
    assert.equal(config.inputSchema.safeParse({ projectPath: PROJECT, query: 'w1' }).success, true);
  });

  it('the renderer’s trace, for a project that is no longer the open one, is refused the same way', async () => {
    assert.deepEqual(await ipcTrace({ projectPath: ELSEWHERE, query: 'w1' }), {
      status: 'error',
      message: 'The requested project is not the currently active project.',
    });
    assert.equal(((await ipcTrace({ projectPath: PROJECT, query: 'w1' })) as { status: string }).status, 'found');
  });
});
