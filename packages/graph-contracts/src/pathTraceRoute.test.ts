/**
 * W-147: Path Trace between two Nodes. Given a target, the trace keeps only
 * the Nodes on a call route from the first Node to the second (founder,
 * 2026-11-20: every Node on any route, the call tree showing the shortest way
 * to each), says so plainly when there is no route, and resolves the target
 * the same way it resolves the entry. `parseTraceQuery` reads the one search
 * field's `from -> to` form.
 *
 * The graph is `fixtures/path-trace-basic`'s:
 *   handleRequest -> serviceA, serviceB; both -> repository;
 *   repository <-> cacheLookup; two unconnected `helper`s.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type PathTraceEdge, type PathTraceNode, parseTraceQuery, traceCallPath } from './index';

const NODES: PathTraceNode[] = [
  { id: 'entry.handleRequest', name: 'handleRequest' },
  { id: 'serviceA.serviceA', name: 'serviceA' },
  { id: 'serviceB.serviceB', name: 'serviceB' },
  { id: 'repository.repository', name: 'repository' },
  { id: 'cache.cacheLookup', name: 'cacheLookup' },
  { id: 'utilA.helper', name: 'helper' },
  { id: 'utilB.helper', name: 'helper' },
];

const calls = (source: string, target: string, kind: PathTraceEdge['kind'] = 'CALLS'): PathTraceEdge => ({ source, target, kind });

const EDGES: PathTraceEdge[] = [
  calls('entry.handleRequest', 'serviceB.serviceB'),
  calls('entry.handleRequest', 'serviceA.serviceA'),
  calls('serviceA.serviceA', 'repository.repository'),
  calls('serviceB.serviceB', 'repository.repository'),
  calls('repository.repository', 'cache.cacheLookup'),
  calls('cache.cacheLookup', 'repository.repository'),
  calls('entry.handleRequest', 'utilA.helper', 'IMPORTS'),
];

function dict<T>(entries: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, entries);
}

describe('W-147: tracing from one Node to another', () => {
  it('keeps both services on the way from handleRequest to repository, and leaves out what repository calls next', () => {
    const result = traceCallPath(NODES, EDGES, 'handleRequest', 'repository');
    assert.deepEqual(result, {
      status: 'found',
      path: ['entry.handleRequest', 'serviceA.serviceA', 'serviceB.serviceB', 'repository.repository'],
      parents: dict({
        'entry.handleRequest': null,
        'serviceA.serviceA': 'entry.handleRequest',
        'serviceB.serviceB': 'entry.handleRequest',
        'repository.repository': 'serviceA.serviceA',
      }),
      depths: dict({ 'entry.handleRequest': 0, 'serviceA.serviceA': 1, 'serviceB.serviceB': 1, 'repository.repository': 2 }),
      target: 'repository.repository',
    });
  });

  it('a route through a call loop keeps the loop: handleRequest to cacheLookup goes through repository', () => {
    const result = traceCallPath(NODES, EDGES, 'handleRequest', 'cacheLookup');
    assert.equal(result.status, 'found');
    assert.deepEqual(new Set(result.status === 'found' ? result.path : []), new Set([
      'entry.handleRequest',
      'serviceA.serviceA',
      'serviceB.serviceB',
      'repository.repository',
      'cache.cacheLookup',
    ]));
    assert.equal(result.status === 'found' ? result.depths['cache.cacheLookup'] : undefined, 3);
  });

  it('a Node that only calls back into the route from beyond the target is not on it', () => {
    // Extra: repository also calls audit, and audit calls serviceA. audit is
    // reachable from handleRequest only by passing repository first.
    const nodes = [...NODES, { id: 'audit.audit', name: 'audit' }];
    const edges = [...EDGES, calls('repository.repository', 'audit.audit'), calls('audit.audit', 'serviceA.serviceA')];
    const result = traceCallPath(nodes, edges, 'handleRequest', 'repository');
    assert.equal(result.status, 'found');
    assert.equal(result.status === 'found' && result.path.includes('audit.audit'), false);
  });

  it('two services that never call each other have no route, and it says neither calls the other', () => {
    assert.deepEqual(traceCallPath(NODES, EDGES, 'serviceA', 'serviceB'), {
      status: 'no-route',
      from: { id: 'serviceA.serviceA', name: 'serviceA' },
      to: { id: 'serviceB.serviceB', name: 'serviceB' },
      reverse: false,
    });
  });

  it('asked the wrong way round, it says the route runs the other way', () => {
    assert.deepEqual(traceCallPath(NODES, EDGES, 'repository', 'handleRequest'), {
      status: 'no-route',
      from: { id: 'repository.repository', name: 'repository' },
      to: { id: 'entry.handleRequest', name: 'handleRequest' },
      reverse: true,
    });
  });

  it('an import is not a call: handleRequest has no route to the helper it only imports', () => {
    const result = traceCallPath(NODES, EDGES, 'handleRequest', 'utilA.helper');
    assert.equal(result.status, 'no-route');
  });

  it('the same Node at both ends is a one-Node route', () => {
    assert.deepEqual(traceCallPath(NODES, EDGES, 'serviceA', 'serviceA'), {
      status: 'found',
      path: ['serviceA.serviceA'],
      parents: dict({ 'serviceA.serviceA': null }),
      depths: dict({ 'serviceA.serviceA': 0 }),
      target: 'serviceA.serviceA',
    });
  });

  it('a target that means two Nodes asks which, and says it is the target that is ambiguous', () => {
    assert.deepEqual(traceCallPath(NODES, EDGES, 'handleRequest', 'helper'), {
      status: 'ambiguous',
      candidates: [
        { id: 'utilA.helper', name: 'helper' },
        { id: 'utilB.helper', name: 'helper' },
      ],
      role: 'to',
    });
  });

  it('an ambiguous start is named as the start', () => {
    const result = traceCallPath(NODES, EDGES, 'helper', 'repository');
    assert.equal(result.status, 'ambiguous');
    assert.equal(result.status === 'ambiguous' ? result.role : undefined, 'from');
  });

  it('a target that matches nothing says the target was not found', () => {
    assert.deepEqual(traceCallPath(NODES, EDGES, 'handleRequest', 'nothingLikeThis'), { status: 'no-path-found', role: 'to' });
  });

  it('without a target, a trace is what it always was: no role, no target', () => {
    const result = traceCallPath(NODES, EDGES, 'helper');
    assert.deepEqual(Object.keys(result).sort(), ['candidates', 'status']);
    const found = traceCallPath(NODES, EDGES, 'handleRequest');
    assert.equal(found.status === 'found' && 'target' in found, false);
    assert.equal(found.status === 'found' && found.path.includes('cache.cacheLookup'), true);
  });
});

describe('W-147: reading "from -> to" in the one search field', () => {
  it('splits on an arrow, with or without spaces, ASCII or Unicode', () => {
    assert.deepEqual(parseTraceQuery('handleRequest -> repository'), { query: 'handleRequest', target: 'repository' });
    assert.deepEqual(parseTraceQuery('handleRequest->repository'), { query: 'handleRequest', target: 'repository' });
    assert.deepEqual(parseTraceQuery('  handleRequest → repository  '), { query: 'handleRequest', target: 'repository' });
  });

  it('a plain query has no target', () => {
    assert.deepEqual(parseTraceQuery('  handleRequest '), { query: 'handleRequest' });
  });

  it('an arrow with nothing after it traces the start alone', () => {
    assert.deepEqual(parseTraceQuery('handleRequest ->'), { query: 'handleRequest' });
  });

  it('a path with a dash is not an arrow', () => {
    assert.deepEqual(parseTraceQuery('src/my-file.ts'), { query: 'src/my-file.ts' });
  });
});

/**
 * W-095: a trace on a large, densely called map could return tens of
 * thousands of Nodes, every one serialized across two process boundaries
 * and drawn as a call-tree row. A trace now returns at most
 * `PATH_TRACE_MAX_NODES` — the nearest ones, since `path` is breadth-first —
 * and says how many it reached in all.
 */
import { PATH_TRACE_MAX_NODES } from './index';

describe('W-095: a trace that reaches more Nodes than it can show', () => {
  const chain = (length: number) => {
    const nodes = Array.from({ length }, (_, i) => ({ id: `n${String(i).padStart(5, '0')}`, name: `step${i}` }));
    const edges = nodes.slice(1).map((node, i) => ({ source: nodes[i]!.id, target: node.id, kind: 'CALLS' as const }));
    return { nodes, edges };
  };

  it('returns the nearest Nodes up to the cap, and the total it reached', () => {
    const { nodes, edges } = chain(PATH_TRACE_MAX_NODES + 500);
    const result = traceCallPath(nodes, edges, 'step0');
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(result.path.length, PATH_TRACE_MAX_NODES);
    assert.equal(result.totalReached, PATH_TRACE_MAX_NODES + 500);
    assert.equal(result.path[0], 'n00000');
    assert.deepEqual(Object.keys(result.parents).sort(), [...result.path].sort(), 'the tree covers exactly the Nodes returned');
    assert.equal(Math.max(...Object.values(result.depths)), PATH_TRACE_MAX_NODES - 1);
  });

  it('a trace within the cap says nothing about a total', () => {
    const { nodes, edges } = chain(10);
    const result = traceCallPath(nodes, edges, 'step0');
    assert.equal(result.status === 'found' && 'totalReached' in result, false);
  });

  it('a route between two Nodes is capped the same way', () => {
    const { nodes, edges } = chain(PATH_TRACE_MAX_NODES + 10);
    const last = nodes.at(-1)!.name;
    const result = traceCallPath(nodes, edges, 'step0', last);
    assert.equal(result.status, 'found');
    if (result.status !== 'found') return;
    assert.equal(result.path.length, PATH_TRACE_MAX_NODES);
    assert.equal(result.totalReached, PATH_TRACE_MAX_NODES + 10);
  });
});
