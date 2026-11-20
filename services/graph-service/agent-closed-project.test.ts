/**
 * W-167: after the human closes the project, the agent tools keep answering
 * (an agent mid-task keeps its map), but every reply says the project is
 * closed: driller is no longer keeping that map up to date, summarising or
 * judging it. Founder decision, 2026-11-20.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`) and the tools'
 * real registered handlers, wired to the getters `index.ts` hands
 * `startMcpServer` (the listener is never bound).
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { fetchMap, getters, index, makeFixtureProject, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();

type ToolHandler = (args: Record<string, unknown>) => Promise<{ content: { type: string; text: string }[]; isError?: boolean }>;
let tools = new Map<string, ToolHandler>();

async function call(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const handler = tools.get(tool);
  assert.ok(handler, `${tool} is registered`);
  const reply = await handler(args);
  return JSON.parse(reply.content[0]!.text) as Record<string, unknown>;
}

before(async () => {
  await startIndexTs(PROJECT);
  // The agent tools serve the map the human was shown.
  await fetchMap();
  const mcp = await import('./mcp-server');
  const captured = getters();
  assert.equal(typeof captured.getClosedProject, 'function', 'index.ts hands startMcpServer its closed-project getter');
  const server = mcp.markingClosedProject(
    {
      registerTool: (name: string, _config: unknown, handler: ToolHandler) => {
        tools.set(name, handler);
      },
    } as unknown as Parameters<typeof mcp.markingClosedProject>[0],
    captured.getClosedProject as Parameters<typeof mcp.markingClosedProject>[1],
  );
  type LookupParams = Parameters<typeof mcp.registerLookupNodeTool>;
  mcp.registerLookupNodeTool(
    server,
    captured.getNodes as LookupParams[1],
    captured.derive as LookupParams[2],
    captured.getFolded as LookupParams[3],
    captured.getFoldedTypes as LookupParams[4],
    captured.getSectionCodeMap as LookupParams[5],
  );
  mcp.registerTracePathTool(server);
});

after(async () => {
  tools = new Map();
  await removeHarnessTempDirs();
});

describe('W-167: agent replies about a project the human closed', () => {
  it('while the project is open, a reply carries no closed notice', async () => {
    const reply = await call('lookup_node', { nodeId: 'w1' });
    assert.equal(reply.status, 'ok');
    assert.equal('projectClosed' in reply, false);
  });

  it('after Close project the tools still answer, and each reply says the project is closed and no longer kept up to date', async () => {
    send({ type: 'graphService:projectClosed', path: PROJECT });
    await waitFor(() => (getters().getClosedProject?.() ? true : undefined), 'the close to land');

    const lookup = await call('lookup_node', { nodeId: 'w1' });
    assert.equal(lookup.status, 'ok', 'the agent still gets its answer');
    const notice = lookup.projectClosed as { projectPath?: string; closedAt?: string; notice?: string } | undefined;
    assert.ok(notice, 'the reply says the project is closed');
    assert.equal(notice.projectPath, PROJECT);
    assert.ok(!Number.isNaN(Date.parse(notice.closedAt ?? '')), `a closing time: ${notice.closedAt}`);
    assert.match(notice.notice ?? '', /closed/i);
    assert.match(notice.notice ?? '', /summar/i, 'it says summaries have stopped');

    const trace = await call('trace_path', { projectPath: PROJECT, query: 'w1' });
    assert.deepEqual(trace.projectClosed, notice, 'every tool says so, the same way');
  });

  it('reopening the project clears the notice', async () => {
    await index(PROJECT);
    await fetchMap();
    const reply = await call('lookup_node', { nodeId: 'w1' });
    assert.equal(reply.status, 'ok');
    assert.equal('projectClosed' in reply, false);
  });
});

describe('W-167: what the notice leaves alone', () => {
  it('a failed tool call (isError) is passed through untouched, closed or not', async () => {
    const { withClosedProjectNotice } = await import('./mcp-server');
    const failure = { content: [{ type: 'text' as const, text: 'Input validation error: nodeId is required' }], isError: true };
    assert.deepEqual(withClosedProjectNotice(failure, { projectPath: PROJECT, closedAt: new Date().toISOString() }), failure);
  });
});
