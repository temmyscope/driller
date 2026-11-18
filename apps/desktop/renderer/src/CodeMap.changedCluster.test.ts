/**
 * P3-11: unit tests for edges surviving LOD clustering — `changedMemberCount`,
 * `clusterEdges`, `highlightEdge`, `assembleRenderedEdges`,
 * `edgeNodeEndpoints`, `edgeClickTarget`, `clusterAriaLabel` and
 * `CodeMapClusterCard`. W-019 (2026-11-18): every edge with a collapsed end is
 * drawn as one line per rendered pair, not only a changed Node's in PR Review;
 * the changed-source accent comes from the real edges it stands for.
 *
 * Run by `npm test` through `scripts/ts-test-loader.mjs`, which is what lets a
 * `.ts` test import from a `.tsx` module.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Edge as FlowEdge } from '@xyflow/react';

import type { Cluster } from '../map/lod';
import {
  CLUSTER_EDGE,
  CodeMapClusterCard,
  MIXED_EDGE_LABEL,
  assembleRenderedEdges,
  clusterEdges,
  changedMemberCount,
  clusterAriaLabel,
  reachedMemberCount,
  edgeClickTarget,
  edgeNodeEndpoints,
  edgeNodePairs,
  highlightEdge,
  pathTraceHighlight,
} from './CodeMap';

const NO_PATH = pathTraceHighlight({ status: 'idle' }, []);
const CHANGED = 'code-map__edge--changed-source';
const PATH = 'code-map__edge--path-highlight';

function edge(source: string, target: string, kind = 'CALLS'): FlowEdge {
  return {
    id: `${source}→${target}:${kind}:0`,
    source,
    target,
    label: kind,
    className: `code-map__edge code-map__edge--${kind.toLowerCase()}`,
  };
}

function classesOf(e: FlowEdge): string[] {
  return (e.className ?? '').split(' ').filter(Boolean);
}

describe('changedMemberCount', () => {
  it('counts only changed members', () => {
    assert.equal(changedMemberCount(['a', 'b', 'c'], new Set(['a', 'c', 'z'])), 2);
    assert.equal(changedMemberCount(['a', 'b'], new Set(['z'])), 0);
    assert.equal(changedMemberCount(['a'], new Set()), 0);
  });
});

describe('clusterEdges', () => {
  // cluster:A holds a, b; cluster:B holds c, d; v and w render as cards.
  const memberToCluster = new Map([
    ['a', 'cluster:A'],
    ['b', 'cluster:A'],
    ['c', 'cluster:B'],
    ['d', 'cluster:B'],
  ]);
  const visible = new Set(['v', 'w']);

  it('re-anchors a clustered changed source on its cluster, target a card or a cluster', () => {
    const out = clusterEdges([edge('a', 'v'), edge('a', 'c')], memberToCluster, visible);
    assert.deepEqual(
      out.map((e) => [e.source, e.target]),
      [
        ['cluster:A', 'v'],
        ['cluster:A', 'cluster:B'],
      ],
    );
    const [first] = out;
    assert.ok(first);
    assert.deepEqual(edgeNodeEndpoints(first), { source: 'a', target: 'v' });
    assert.equal(first.data?.kind, CLUSTER_EDGE);
  });

  it('re-anchors a changed card whose target is clustered', () => {
    const out = clusterEdges([edge('v', 'c')], memberToCluster, visible);
    assert.deepEqual(
      out.map((e) => [e.source, e.target]),
      [['v', 'cluster:B']],
    );
    const [only] = out;
    assert.ok(only);
    assert.deepEqual(edgeNodeEndpoints(only), { source: 'v', target: 'c' });
  });

  it('collapses two changed members pointing at different members of one target cluster into one edge', () => {
    const out = clusterEdges([edge('a', 'c'), edge('b', 'd')], memberToCluster, visible);
    assert.equal(out.length, 1);
    const [only] = out;
    assert.ok(only);
    assert.deepEqual([only.source, only.target], ['cluster:A', 'cluster:B']);
    assert.deepEqual(
      edgeNodePairs(only).map((pair) => [pair.source, pair.target]),
      [
        ['a', 'c'],
        ['b', 'd'],
      ],
    );
  });

  it('skips same-cluster edges, card-to-card edges and unresolvable ends', () => {
    const out = clusterEdges(
      [edge('a', 'b'), edge('a', 'ghost'), edge('a', 'a'), edge('v', 'w'), edge('ghost', 'c')],
      memberToCluster,
      visible,
    );
    assert.deepEqual(out, []);
  });

  it('W-019: draws an edge between two collapsed clusters whether or not anything changed', () => {
    const out = clusterEdges([edge('b', 'c'), edge('a', 'd')], memberToCluster, visible);
    assert.deepEqual(
      out.map((e) => [e.source, e.target]),
      [['cluster:A', 'cluster:B']],
      'one line for the pair, standing for both real edges',
    );
    assert.deepEqual(
      edgeNodePairs(out[0]!).map((pair) => [pair.source, pair.target]),
      [
        ['b', 'c'],
        ['a', 'd'],
      ],
    );
  });

  it('keeps a shared kind, and labels mixed kinds "mixed" with no kind class', () => {
    const [same] = clusterEdges(
      [edge('a', 'v', 'IMPORTS'), edge('b', 'v', 'IMPORTS')],
      memberToCluster,
      visible,
    );
    assert.ok(same);
    assert.equal(same.label, 'IMPORTS');
    assert.deepEqual(classesOf(same), ['code-map__edge', 'code-map__edge--imports']);

    const [mixed] = clusterEdges(
      [edge('a', 'v', 'CALLS'), edge('b', 'v', 'USAGE')],
      memberToCluster,
      visible,
    );
    assert.ok(mixed);
    assert.equal(mixed.label, MIXED_EDGE_LABEL);
    assert.deepEqual(classesOf(mixed), ['code-map__edge']);
  });

  it('gives each rendered pair a unique id', () => {
    const out = clusterEdges(
      [edge('a', 'v'), edge('a', 'w'), edge('a', 'c'), edge('v', 'd')],
      memberToCluster,
      visible,
    );
    assert.equal(out.length, 4);
    assert.equal(new Set(out.map((e) => e.id)).size, 4);
  });

  it('draws nothing when nothing is clustered', () => {
    assert.deepEqual(clusterEdges([edge('a', 'v')], new Map(), visible), []);
  });
});

describe('highlightEdge', () => {
  it('accents an edge leaving a directly rendered changed Node, as before', () => {
    const out = highlightEdge(edge('a', 'b'), NO_PATH, new Set(['a']));
    assert.ok(classesOf(out).includes(CHANGED));
  });

  it('leaves an edge from an unchanged source untouched', () => {
    const input = edge('b', 'a');
    assert.equal(highlightEdge(input, NO_PATH, new Set(['a'])), input);
  });

  const memberToCluster = new Map([
    ['a', 'cluster:A'],
    ['x', 'cluster:A'],
  ]);

  it('W-019: accents a cluster edge only when one of the edges it stands for leaves a changed Node', () => {
    const [fromChanged] = clusterEdges([edge('a', 'v'), edge('x', 'v')], memberToCluster, new Set(['v']));
    assert.ok(fromChanged);
    assert.ok(classesOf(highlightEdge(fromChanged, NO_PATH, new Set(['a']))).includes(CHANGED));

    // `a` changed, but this line stands only for `x`'s edge: no accent.
    const [fromUnchanged] = clusterEdges([edge('x', 'v')], memberToCluster, new Set(['v']));
    assert.ok(fromUnchanged);
    assert.ok(!classesOf(highlightEdge(fromUnchanged, NO_PATH, new Set(['a']))).includes(CHANGED));
  });

  it('lets the path highlight win on a synthetic edge on a found path (real endpoints, CALLS only)', () => {
    const found = pathTraceHighlight({
      status: 'found',
      path: ['a', 'v'],
      parents: { a: null, v: 'a' },
      depths: { a: 0, v: 1 },
    }, [{ source: 'a', target: 'v' }]);
    const [calls] = clusterEdges([edge('a', 'v')], memberToCluster, new Set(['v']));
    assert.ok(calls);
    const out = highlightEdge(calls, found, new Set(['a']));
    assert.ok(classesOf(out).includes(PATH));
    assert.ok(!classesOf(out).includes(CHANGED));

    // A same-pair IMPORTS edge is not a CALLS step: it keeps the changed accent.
    const [imports] = clusterEdges(
      [edge('a', 'v', 'IMPORTS')],
      memberToCluster,
      new Set(['v']),
    );
    assert.ok(imports);
    const importsOut = highlightEdge(imports, found, new Set(['a']));
    assert.ok(classesOf(importsOut).includes(CHANGED));
    assert.ok(!classesOf(importsOut).includes(PATH));
  });

  it('lets the path highlight win on a synthetic edge in a neighbors trace, any kind', () => {
    const neighbors = pathTraceHighlight({
      status: 'neighbors',
      originId: 'a',
      direction: 'callees',
      nodeIds: ['a', 'v'],
      edgeKeys: ['a→v'],
      neighborIds: ['v'],
    }, []);
    const [imports] = clusterEdges(
      [edge('a', 'v', 'IMPORTS')],
      memberToCluster,
      new Set(['v']),
    );
    assert.ok(imports);
    const out = highlightEdge(imports, neighbors, new Set(['a']));
    assert.ok(classesOf(out).includes(PATH));
    assert.ok(!classesOf(out).includes(CHANGED));
  });
});

describe('assembleRenderedEdges', () => {
  const clusters: Cluster[] = [
    { id: 'cluster:A', nodeIds: ['a', 'b'], position: { x: 0, y: 0 } },
    { id: 'cluster:B', nodeIds: ['c'], position: { x: 500, y: 0 } },
  ];
  const flowEdges = [edge('a', 'v'), edge('v', 'w'), edge('b', 'c')];
  const base = {
    flowEdges,
    clusters,
    expandedClusterIds: new Set<string>(),
    visibleNodeIds: new Set(['v', 'w']),
    pathHighlight: NO_PATH,
  };

  it('gives a changed Node inside an unexpanded cluster a changed-source edge from its cluster (PR Review)', () => {
    const out = assembleRenderedEdges({ ...base, changedNodeIds: new Set(['a']) });
    const fromCluster = out.filter((e) => e.source === 'cluster:A' && e.target === 'v');
    assert.equal(fromCluster.length, 1);
    const [only] = fromCluster;
    assert.ok(only);
    assert.equal(only.target, 'v');
    assert.ok(classesOf(only).includes(CHANGED));
    // The ordinary card-to-card edge still renders, unaccented.
    const cardEdge = out.find((e) => e.source === 'v' && e.target === 'w');
    assert.ok(cardEdge);
    assert.ok(!classesOf(cardEdge).includes(CHANGED));
    // W-019: `b` is unchanged, so its cluster-to-cluster edge is drawn, unaccented.
    const toB = out.find((e) => e.target === 'cluster:B');
    assert.ok(toB, 'the edge between the two collapsed clusters is drawn');
    assert.ok(!classesOf(toB).includes(CHANGED));
  });

  it('W-019: outside PR Review, an edge with a collapsed end is still drawn, never accented', () => {
    const out = assembleRenderedEdges({ ...base, changedNodeIds: new Set() });
    assert.deepEqual(
      out.map((e) => [e.source, e.target]),
      [
        ['v', 'w'],
        ['cluster:A', 'v'],
        ['cluster:A', 'cluster:B'],
      ],
    );
    assert.ok(out.every((e) => !classesOf(e).includes(CHANGED)));
  });

  it('treats an expanded cluster’s members as cards, not as a cluster', () => {
    const out = assembleRenderedEdges({
      ...base,
      expandedClusterIds: new Set(['cluster:A']),
      visibleNodeIds: new Set(['v', 'w', 'a', 'b']),
      changedNodeIds: new Set(['a']),
    });
    const fromA = out.find((e) => e.source === 'a' && e.target === 'v');
    assert.ok(fromA);
    assert.ok(classesOf(fromA).includes(CHANGED));
    assert.equal(
      out.some((e) => e.source === 'cluster:A'),
      false,
    );
  });
});

describe('edgeClickTarget', () => {
  const memberToCluster = new Map([
    ['a', 'cluster:A'],
    ['b', 'cluster:A'],
    ['c', 'cluster:B'],
    ['d', 'cluster:B'],
  ]);
  const [collapsed] = clusterEdges(
    [edge('a', 'c'), edge('b', 'd')],
    memberToCluster,
    new Set(),
  );

  it('resolves a synthetic edge on the pair touching the focused Node', () => {
    assert.ok(collapsed);
    assert.equal(edgeClickTarget(collapsed, 'b'), 'd');
    assert.equal(edgeClickTarget(collapsed, 'd'), 'b');
  });

  it('falls back to the first pair, never a cluster id', () => {
    assert.ok(collapsed);
    assert.equal(edgeClickTarget(collapsed, null), 'c');
    assert.equal(edgeClickTarget(collapsed, 'unrelated'), 'c');
  });

  it('keeps an ordinary edge’s behavior', () => {
    assert.equal(edgeClickTarget(edge('a', 'b'), 'a'), 'b');
    assert.equal(edgeClickTarget(edge('a', 'b'), 'b'), 'a');
    assert.equal(edgeClickTarget(edge('a', 'b'), null), 'b');
  });

  it('ignores data without the cluster-edge marker', () => {
    const forged: FlowEdge = { ...edge('a', 'b'), data: { nodePairs: [{ source: 'x', target: 'y' }] } };
    assert.deepEqual(edgeNodeEndpoints(forged), { source: 'a', target: 'b' });
    assert.equal(edgeClickTarget(forged, null), 'b');
  });
});

describe('clusterAriaLabel', () => {
  it('appends ", N changed" only when a member changed', () => {
    assert.equal(clusterAriaLabel(4, false, 0), 'Cluster of 4 Nodes, expand');
    assert.equal(clusterAriaLabel(4, false, 2), 'Cluster of 4 Nodes, expand, 2 changed');
    assert.equal(clusterAriaLabel(900, true, 1), 'Cluster of 900 Nodes, too many to expand — zoom in, 1 changed');
  });

  it('uses the shared count formatter (FIX-3)', () => {
    assert.equal(clusterAriaLabel(1, false, 0), 'Cluster of 1 Node, expand');
    assert.equal(
      clusterAriaLabel(5200, true, 1234),
      'Cluster of 5,200 Nodes, too many to expand — zoom in, 1,234 changed',
    );
  });
});

interface HostElement {
  type: unknown;
  props: Record<string, unknown>;
}

function isHostElement(value: unknown): value is HostElement {
  return typeof value === 'object' && value !== null && 'type' in value && 'props' in value;
}

/** Host elements only — `Handle` (a hook-using xyflow component) is not expanded. */
function hostTree(node: unknown, out: HostElement[] = []): HostElement[] {
  if (Array.isArray(node)) {
    for (const child of node) {
      hostTree(child, out);
    }
    return out;
  }
  if (!isHostElement(node)) {
    return out;
  }
  out.push(node);
  if (typeof node.type === 'string') {
    hostTree(node.props.children, out);
  }
  return out;
}

function textContent(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(textContent).join('');
  }
  return isHostElement(node) && typeof node.type === 'string' ? textContent(node.props.children) : '';
}

function renderClusterCard(changedCount: number): HostElement {
  const cluster: Cluster = { id: 'cluster:A', nodeIds: ['a', 'b', 'c', 'd'], position: { x: 0, y: 0 } };
  const props = { data: { cluster, onExpand: () => {}, changedCount } } as unknown as Parameters<
    typeof CodeMapClusterCard
  >[0];
  const root = CodeMapClusterCard(props) as unknown;
  assert.ok(isHostElement(root));
  return root;
}

describe('CodeMapClusterCard', () => {
  it('marks a cluster with 2 changed members', () => {
    const root = renderClusterCard(2);
    assert.ok(String(root.props.className).split(' ').includes('code-map__cluster--changed'));
    assert.equal(root.props['aria-label'], 'Cluster of 4 Nodes, expand, 2 changed');
    const marker = hostTree(root).find((el) => el.props.className === 'code-map__cluster-changed');
    assert.ok(marker);
    assert.equal(marker.props['aria-hidden'], 'true');
    assert.equal(textContent(marker), '2 changed');
  });

  it('carries no changed marker at 0', () => {
    const root = renderClusterCard(0);
    assert.ok(!String(root.props.className).split(' ').includes('code-map__cluster--changed'));
    assert.equal(root.props['aria-label'], 'Cluster of 4 Nodes, expand');
    assert.equal(
      hostTree(root).some((el) => el.props.className === 'code-map__cluster-changed'),
      false,
    );
  });
});

/**
 * W-020: a Node folded into a still-collapsed cluster never picks up the
 * blast-radius highlight, so part of "how far the change reaches" was
 * invisible. The cluster card now counts its members in the blast radius —
 * beyond the changed ones, which it already counts — in visible text and in
 * its accessible name.
 */
describe('W-020: a collapsed cluster counts its members in the blast radius', () => {
  it('counts members reached, never the changed ones twice', () => {
    const blast = new Set(['a', 'b', 'c', 'x']);
    const changed = new Set(['a']);
    assert.equal(reachedMemberCount(['a', 'b', 'c', 'd'], blast, changed), 2);
    assert.equal(reachedMemberCount(['d'], blast, changed), 0);
    assert.equal(reachedMemberCount(['a', 'b'], new Set(), changed), 0);
  });

  it('says it in the accessible name, after the changed count', () => {
    assert.equal(clusterAriaLabel(4, false, 1, 0, 2), 'Cluster of 4 Nodes, expand, 1 changed, 2 in the blast radius');
    assert.equal(clusterAriaLabel(4, false, 0, 0, 1), 'Cluster of 4 Nodes, expand, 1 in the blast radius');
    assert.equal(clusterAriaLabel(4, false, 0, 0, 0), 'Cluster of 4 Nodes, expand');
  });

  it('shows it on the card, never colour-only', () => {
    const cluster: Cluster = { id: 'cluster:A', nodeIds: ['a', 'b', 'c', 'd'], position: { x: 0, y: 0 } };
    const props = { data: { cluster, onExpand: () => {}, changedCount: 0, reachedCount: 3 } } as unknown as Parameters<
      typeof CodeMapClusterCard
    >[0];
    const root = CodeMapClusterCard(props) as unknown;
    assert.ok(isHostElement(root));
    assert.ok(String(root.props.className).split(' ').includes('code-map__cluster--blast-radius'));
    assert.equal(root.props['aria-label'], 'Cluster of 4 Nodes, expand, 3 in the blast radius');
    const marker = hostTree(root).find((el) => el.props.className === 'code-map__cluster-reached');
    assert.ok(marker, 'a visible marker');
    assert.equal(textContent(marker), '3 in blast radius');
  });
});
