/**
 * W-184 (MCP 1.22.0): agents get a method's composed name too. Every Node
 * the tools return by name carries `displayName` beside its unchanged
 * `name` — `Ledger.record` for a method, the name itself otherwise — and
 * `lookup_node` returns the method's `memberOf` (its type, and what that
 * type implements). `trace_path` accepts the composed name.
 *
 * Runs the real `index.ts` pipeline (`scoped-code-map-harness.ts`) over the
 * scoped-map fixture plus two classes' `record` methods, as
 * `runCodeMapQueries` delivers them (with `memberOf`), and calls the
 * registered tool handlers.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import type { CodeMapNodeWithSignalSources } from './mcp-client';
import { SCOPED_MAP_FIXTURE } from './scoped-code-map-fixture';
import { fetchMap, getters, makeFixtureProject, removeHarnessTempDirs, startIndexTs } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();

type ToolHandler = (args: Record<string, unknown>) => Promise<{ content: { type: string; text: string }[] }>;
const tools = new Map<string, ToolHandler>();

async function call(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const reply = await tools.get(tool)!(args);
  return JSON.parse(reply.content[0]!.text) as Record<string, unknown>;
}

const fn = (id: string, name: string, file: string, line: number, extra: Partial<CodeMapNodeWithSignalSources> = {}) => ({
  id,
  name,
  file,
  startLine: line,
  endLine: line + 4,
  kind: 'Function' as const,
  summaryStatus: 'pending' as const,
  riskSignals: [],
  ...extra,
});

const PRICE_SOURCE = {
  ...fn('billing.PriceSource', 'PriceSource', 'billing/contracts.ts', 1),
  kind: 'Interface' as const,
};
const LEDGER_RECORD = fn('billing.Ledger.record', 'record', 'billing/ledger.ts', 3, {
  memberOf: { id: 'billing.Ledger', name: 'Ledger' },
});
const ORDER_RECORD = fn('billing.Order.record', 'record', 'billing/order.ts', 3, {
  memberOf: { id: 'billing.Order', name: 'Order' },
});
const CHECKOUT = fn('billing.checkout', 'checkout', 'billing/checkout.ts', 1);
const HELPERS = ['tax', 'round', 'audit'].map((name, i) => fn(`billing.${name}`, name, 'billing/helpers.ts', 10 * i + 1));

const calls = (source: { id: string }, target: { id: string }) => ({ source: source.id, target: target.id, kind: 'CALLS' as const });

before(async () => {
  (globalThis as { __harnessFixtureOverride?: unknown }).__harnessFixtureOverride = {
    ...SCOPED_MAP_FIXTURE,
    nodes: [...SCOPED_MAP_FIXTURE.nodes, PRICE_SOURCE, LEDGER_RECORD, ORDER_RECORD, CHECKOUT, ...HELPERS],
    edges: [
      ...SCOPED_MAP_FIXTURE.edges,
      calls(CHECKOUT, LEDGER_RECORD),
      // `Order.record` calls three helpers and nothing calls it: an entry candidate.
      ...HELPERS.map((helper) => calls(ORDER_RECORD, helper)),
    ],
    implementsLinks: [...(SCOPED_MAP_FIXTURE.implementsLinks ?? []), { source: 'billing.Ledger', target: PRICE_SOURCE.id }],
  };
  await startIndexTs(PROJECT);
  await fetchMap();
  const mcp = await import('./mcp-server');
  const captured = getters();
  const server = {
    registerTool: (name: string, _config: unknown, handler: ToolHandler) => {
      tools.set(name, handler);
    },
  } as unknown as Parameters<typeof mcp.registerLookupNodeTool>[0];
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
  mcp.registerListEntryCandidatesTool(server);
});

after(async () => {
  (globalThis as { __harnessFixtureOverride?: unknown }).__harnessFixtureOverride = undefined;
  await removeHarnessTempDirs();
});

type Named = { id: string; name: string; displayName?: string };
const names = (list: unknown) => (list as Named[]).map(({ id, name, displayName }) => ({ id, name, displayName }));

describe('W-184: agents read a method by its type', () => {
  it('lookup_node gives a method its displayName and its type, name unchanged', async () => {
    const reply = await call('lookup_node', { nodeId: LEDGER_RECORD.id });
    assert.equal(reply.status, 'ok');
    const node = reply.node as Named & { memberOf?: unknown };
    assert.equal(node.name, 'record');
    assert.equal(node.displayName, 'Ledger.record');
    assert.deepEqual(node.memberOf, { id: 'billing.Ledger', name: 'Ledger', implements: [PRICE_SOURCE.id] });
  });

  it('lookup_node gives a function its own name as displayName', async () => {
    const node = (await call('lookup_node', { nodeId: CHECKOUT.id })).node as Named;
    assert.equal(node.displayName, 'checkout');
  });

  it('trace_path names each candidate by its type, and traces from the composed name', async () => {
    const ambiguous = await call('trace_path', { projectPath: PROJECT, query: 'record' });
    assert.equal(ambiguous.status, 'ambiguous');
    assert.deepEqual(names(ambiguous.candidates), [
      { id: LEDGER_RECORD.id, name: 'record', displayName: 'Ledger.record' },
      { id: ORDER_RECORD.id, name: 'record', displayName: 'Order.record' },
    ]);
    const found = await call('trace_path', { projectPath: PROJECT, query: 'checkout', to: 'Ledger.record' });
    assert.equal(found.status, 'found');
    assert.deepEqual(found.path, [CHECKOUT.id, LEDGER_RECORD.id]);
  });

  it('list_entry_candidates names a method candidate by its type', async () => {
    const listed = await call('list_entry_candidates', { projectPath: PROJECT });
    assert.equal(listed.status, 'found');
    const order = names(listed.candidates).find((candidate) => candidate.id === ORDER_RECORD.id);
    assert.deepEqual(order, { id: ORDER_RECORD.id, name: 'record', displayName: 'Order.record' });
  });
});
