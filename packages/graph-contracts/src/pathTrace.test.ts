/**
 * FIX-2: `traceCallPath`'s `found` result carries the BFS tree (`parents`,
 * `depths`) alongside the unchanged visit-order `path` — one case per row of
 * the spec's I/O & Edge-Case Matrix, plus the checked-in
 * `fixtures/path-trace-basic` call graph (fan-in + cycle).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type PathTraceEdge, type PathTraceNode, traceCallPath } from './index';

function nodes(...ids: string[]): PathTraceNode[] {
  return ids.map((id) => ({ id, name: id }));
}

/** A null-prototype record, matching what `traceCallPath` returns for `parents`/`depths`. */
function dict<T>(entries: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, entries);
}

function edge(source: string, target: string, kind: PathTraceEdge['kind'] = 'CALLS'): PathTraceEdge {
  return { source, target, kind };
}

describe('traceCallPath BFS tree (FIX-2)', () => {
  it('siblings of the entry are both children of the entry, not of each other', () => {
    // E calls A and B; A calls C. Edges deliberately out of order.
    const result = traceCallPath(nodes('E', 'A', 'B', 'C'), [edge('A', 'C'), edge('E', 'B'), edge('E', 'A')], 'E');
    assert.deepEqual(result, {
      status: 'found',
      path: ['E', 'A', 'B', 'C'],
      parents: dict({ E: null, A: 'E', B: 'E', C: 'A' }),
      depths: dict({ E: 0, A: 1, B: 1, C: 2 }),
    });
  });

  it('a linear chain is a chain', () => {
    const result = traceCallPath(nodes('E', 'A', 'B'), [edge('E', 'A'), edge('A', 'B')], 'E');
    assert.deepEqual(result, {
      status: 'found',
      path: ['E', 'A', 'B'],
      parents: dict({ E: null, A: 'E', B: 'A' }),
      depths: dict({ E: 0, A: 1, B: 2 }),
    });
  });

  it('a cycle back to the entry visits the entry once and keeps its parent null', () => {
    const result = traceCallPath(nodes('E', 'A'), [edge('E', 'A'), edge('A', 'E')], 'E');
    assert.deepEqual(result, {
      status: 'found',
      path: ['E', 'A'],
      parents: dict({ E: null, A: 'E' }),
      depths: dict({ E: 0, A: 1 }),
    });
  });

  it('a leaf entry is a single-Node tree', () => {
    const result = traceCallPath(nodes('E', 'X'), [edge('X', 'E')], 'E');
    assert.deepEqual(result, { status: 'found', path: ['E'], parents: dict({ E: null }), depths: dict({ E: 0 }) });
  });

  it('first discovery wins on fan-in, and non-CALLS / dangling edges add no parents', () => {
    // fixtures/path-trace-basic: handleRequest -> serviceA, serviceB; both
    // -> repository; repository <-> cacheLookup.
    const result = traceCallPath(
      nodes('handleRequest', 'serviceA', 'serviceB', 'repository', 'cacheLookup', 'other'),
      [
        edge('handleRequest', 'serviceB'),
        edge('handleRequest', 'serviceA'),
        edge('serviceB', 'repository'),
        edge('serviceA', 'repository'),
        edge('repository', 'cacheLookup'),
        edge('cacheLookup', 'repository'),
        edge('handleRequest', 'other', 'IMPORTS'),
        edge('handleRequest', 'ghost'),
      ],
      'handleRequest',
    );
    assert.deepEqual(result, {
      status: 'found',
      path: ['handleRequest', 'serviceA', 'serviceB', 'repository', 'cacheLookup'],
      parents: dict({
        handleRequest: null,
        serviceA: 'handleRequest',
        serviceB: 'handleRequest',
        repository: 'serviceA',
        cacheLookup: 'repository',
      }),
      depths: dict({ handleRequest: 0, serviceA: 1, serviceB: 1, repository: 2, cacheLookup: 3 }),
    });
  });

  it('every non-entry parent edge is a real CALLS edge, and parents/depths cover exactly the path', () => {
    const edges = [edge('E', 'B'), edge('E', 'A'), edge('A', 'C'), edge('B', 'C'), edge('C', 'D'), edge('D', 'A')];
    const result = traceCallPath(nodes('E', 'A', 'B', 'C', 'D'), edges, 'E');
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.deepEqual(Object.keys(result.parents).sort(), [...result.path].sort());
    assert.deepEqual(Object.keys(result.depths).sort(), [...result.path].sort());
    for (const id of result.path.slice(1)) {
      const parent: string = result.parents[id]!;
      assert.ok(edges.some((e) => e.kind === 'CALLS' && e.source === parent && e.target === id), `${parent}→${id}`);
      assert.equal(result.depths[id], result.depths[parent]! + 1);
    }
  });

  it('uses null-prototype records, so a Node id like __proto__ or constructor is just a key', () => {
    const result = traceCallPath(nodes('E', '__proto__', 'constructor'), [edge('E', '__proto__'), edge('__proto__', 'constructor')], 'E');
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(Object.getPrototypeOf(result.parents), null);
    assert.equal(Object.getPrototypeOf(result.depths), null);
    assert.deepEqual(Object.keys(result.parents), ['E', '__proto__', 'constructor']);
    assert.equal(result.parents['__proto__'], 'E');
    assert.equal(result.parents['constructor'], '__proto__');
    assert.equal(result.depths['constructor'], 2);
  });

  it('is deterministic: same input, same tree', () => {
    const run = () => traceCallPath(nodes('E', 'A', 'B', 'C'), [edge('E', 'B'), edge('E', 'A'), edge('B', 'C')], 'E');
    assert.deepEqual(run(), run());
  });
});

/**
 * W-087: the substring tier matched a Node's `name` only, so a partial file
 * path — a natural query — found nothing, though ids are qualified names
 * that carry the path (`<project>.packages.auth.session.validate`). A
 * fourth tier, tried only when no name matched, matches the id, with the
 * query written the way ids are: separators as dots, a source extension
 * dropped.
 */
describe('W-087: a partial file path finds the Node', () => {
  const nodes = [
    { id: 'proj.packages.auth.session.validate', name: 'validate' },
    { id: 'proj.packages.auth.token.refresh', name: 'refresh' },
    { id: 'proj.packages.billing.invoice.total', name: 'total' },
  ];
  const callsNone: { source: string; target: string; kind: 'CALLS' }[] = [];
  const startOf = (query: string) => {
    const result = traceCallPath(nodes, callsNone, query);
    return result.status === 'found' ? result.path[0] : result.status === 'ambiguous' ? result.candidates.map((c) => c.id) : result.status;
  };

  it('a path, slashes and all, with or without its extension', () => {
    assert.equal(startOf('auth/session'), 'proj.packages.auth.session.validate');
    assert.equal(startOf('packages/billing/invoice.ts'), 'proj.packages.billing.invoice.total');
    assert.equal(startOf('auth\\token'), 'proj.packages.auth.token.refresh');
  });

  it('a path shared by several Nodes is ambiguous, with all of them', () => {
    assert.deepEqual(startOf('packages/auth'), ['proj.packages.auth.session.validate', 'proj.packages.auth.token.refresh']);
  });

  it('a name still wins: the id tier is tried only when no name matches', () => {
    assert.equal(startOf('total'), 'proj.packages.billing.invoice.total');
    assert.equal(startOf('refr'), 'proj.packages.auth.token.refresh');
  });

  it('nothing matching anywhere is still no path', () => {
    assert.equal(startOf('payments/stripe'), 'no-path-found');
  });
});

/**
 * W-123: how a query that could mean several Nodes resolves. Tiers in order —
 * exact id, exact name, name substring, id fragment — and the first tier with
 * any match decides: one match is the entry, several are `ambiguous` with all
 * of them sorted by id, and an exact id always wins outright.
 */
describe('W-123: a query that could mean several Nodes', () => {
  // Two `save` functions in different files, a `saveAll`, and a `loader`.
  const NODES: PathTraceNode[] = [
    { id: 'orders.ts.save', name: 'save' },
    { id: 'carts.ts.save', name: 'save' },
    { id: 'orders.ts.saveAll', name: 'saveAll' },
    { id: 'loader.ts.load', name: 'load' },
  ];
  const outcome = (query: string) => {
    const result = traceCallPath(NODES, [], query);
    return result.status === 'found' ? result.path[0] : result.status === 'ambiguous' ? result.candidates : result.status;
  };

  it('two Nodes with the exact name asked for are both offered, sorted by id, and nothing looser joins them', () => {
    assert.deepEqual(outcome('save'), [
      { id: 'carts.ts.save', name: 'save' },
      { id: 'orders.ts.save', name: 'save' },
    ]);
  });

  it('naming one of them by its id picks it, however many share its name', () => {
    assert.equal(outcome('orders.ts.save'), 'orders.ts.save');
    assert.equal(outcome('ORDERS.TS.SAVE'), 'orders.ts.save', 'case does not matter');
  });

  it('a unique exact name is the entry even when other names contain it', () => {
    assert.equal(outcome('saveAll'), 'orders.ts.saveAll');
  });

  it('a fragment matching one name resolves; matching several is ambiguous', () => {
    assert.equal(outcome('loa'), 'loader.ts.load');
    assert.deepEqual(
      (outcome('sav') as { id: string }[]).map((candidate) => candidate.id),
      ['carts.ts.save', 'orders.ts.save', 'orders.ts.saveAll'],
    );
  });

  it('a query that matches nothing is no-path-found', () => {
    assert.equal(outcome('checkout'), 'no-path-found');
  });
});
