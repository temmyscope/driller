/**
 * W-184: class methods are Code Map Nodes, named by the type they are
 * defined in.
 *
 * The backend labels a method `Method`, not `Function`, and the map used to
 * fetch `Function|Interface|Type|Module` only, so a Go service lost most of
 * its code (654 of its 948 functions are methods) and a TypeScript class's
 * methods never showed. Now a method is a Function-kind Node with
 * `memberOf`: the type its `parent_class` and its `DEFINES_METHOD` edge both
 * name, plus the interfaces that type implements (backend `IMPLEMENTS`).
 * Nothing is inferred: a method whose two records disagree keeps its bare
 * name.
 *
 * Driven end to end through the real queries and parsers
 * (`runCodeMapQueries`) and the production pipeline
 * (`fetchProductionCodeMap`), over `fake-cbm-graph.ts`. The graph is shaped
 * as the backend reports a Go service and a TypeScript class (live, on
 * 2026-12-28): a Go receiver method's id has no receiver in it.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { nodeDisplayName } from '@driller/graph-contracts';

import { type FakeGraph, type FakeGraphEdge, type FakeGraphNode, fakeCbmClient } from './fake-cbm-graph';
import { runCodeMapQueries } from './mcp-client';
import { fetchProductionCodeMap } from './production-code-map';

const P = 'Users-dev-feed';
const ROOT = '/Users/dev/feed';

function node(label: string, id: string, name: string, file: string, start: number, extra: FakeGraphNode['props'] = {}): FakeGraphNode {
  return {
    labels: [label],
    props: { qualified_name: `${P}.${id}`, name, file_path: file, start_line: start, end_line: start + 9, ...extra },
  };
}
const edge = (type: string, source: string, target: string, props?: FakeGraphEdge['props']): FakeGraphEdge => ({
  type,
  source: `${P}.${source}`,
  target: `${P}.${target}`,
  ...(props ? { props } : {}),
});

const CIRCLE_GO = 'internal/usecase/repo/circle/community.go';
const MEDIA_GO = 'internal/usecase/repo/media/media.go';
const BILLING_TS = 'src/billing.ts';

/** The graph every test starts from. */
function graph(): FakeGraph {
  return {
    nodes: [
      node('Function', 'internal.controller.http.v1.createCircle', 'createCircle', 'internal/controller/http/v1/circle.go', 20),
      node('Interface', 'internal.usecase.CircleRepository', 'CircleRepository', 'internal/usecase/circle.go', 10),
      node('Method', 'internal.usecase.CircleRepository.Create', 'Create', 'internal/usecase/circle.go', 18, {
        parent_class: `${P}.internal.usecase.CircleRepository`,
      }),
      node('Struct', 'internal.usecase.repo.circle.CircleRepository', 'CircleRepository', CIRCLE_GO, 30),
      node('Method', 'internal.usecase.repo.circle.Create', 'Create', CIRCLE_GO, 81, {
        parent_class: `${P}.internal.usecase.repo.circle.CircleRepository`,
        complexity: 4,
      }),
      // Go's receiver-less method ids let two types' `Create` share one
      // Node, which the backend then gives two DEFINES_METHOD edges and one
      // `parent_class` that is neither of them.
      node('Interface', 'internal.usecase.repo.media.MediaRepo', 'MediaRepo', MEDIA_GO, 10),
      node('Struct', 'internal.usecase.repo.media.mediaRepo', 'mediaRepo', MEDIA_GO, 30),
      node('Method', 'internal.usecase.repo.media.Create', 'Create', MEDIA_GO, 42, {
        parent_class: `${P}.internal.usecase.repo.media.someOtherRepo`,
      }),
      node('Class', 'src.billing.Ledger', 'Ledger', BILLING_TS, 1),
      node('Method', 'src.billing.Ledger.record', 'record', BILLING_TS, 3, { parent_class: `${P}.src.billing.Ledger` }),
      node('Class', 'src.invoice.Invoice', 'Invoice', 'src/invoice.ts', 1),
      node('Method', 'src.invoice.Invoice.addLine', 'addLine', 'src/invoice.ts', 4, { parent_class: `${P}.src.invoice.Invoice` }),
      node('Module', 'src.billing.test', 'src/billing.test.ts', 'src/billing.test.ts', 1, { is_test: true }),
      { labels: ['File'], props: { qualified_name: `${P}.src.billing.ts.__file__`, file_path: BILLING_TS, change_count: 2 } },
    ],
    edges: [
      edge('CALLS', 'internal.controller.http.v1.createCircle', 'internal.usecase.repo.circle.Create'),
      edge('CALLS', 'internal.usecase.repo.circle.Create', 'internal.usecase.repo.media.Create'),
      edge('DEFINES_METHOD', 'internal.usecase.CircleRepository', 'internal.usecase.CircleRepository.Create'),
      edge('DEFINES_METHOD', 'internal.usecase.repo.circle.CircleRepository', 'internal.usecase.repo.circle.Create'),
      edge('DEFINES_METHOD', 'internal.usecase.repo.media.MediaRepo', 'internal.usecase.repo.media.Create'),
      edge('DEFINES_METHOD', 'internal.usecase.repo.media.mediaRepo', 'internal.usecase.repo.media.Create'),
      edge('DEFINES_METHOD', 'src.billing.Ledger', 'src.billing.Ledger.record'),
      edge('DEFINES_METHOD', 'src.invoice.Invoice', 'src.invoice.Invoice.addLine'),
      edge('IMPLEMENTS', 'internal.usecase.repo.circle.CircleRepository', 'internal.usecase.CircleRepository'),
      edge('CALLS', 'src.billing.test', 'src.billing.Ledger.record', { strategy: 'import_map', confidence: 0.95, line: 7 }),
      edge('SIMILAR_TO', 'src.billing.Ledger.record', 'src.invoice.Invoice.addLine', { jaccard: 0.98, same_file: false }),
    ],
  };
}

const id = (local: string): string => `${P}.${local}`;

async function productionMap(fail: (query: string) => boolean = () => false) {
  const client = fakeCbmClient(graph(), fail);
  return fetchProductionCodeMap(P, ROOT, 'W-184 test', {
    includeTestedBy: true,
    includeImplements: true,
    includeSimilar: true,
    fetch: (project, _timeout, options) => runCodeMapQueries(client, project, options ?? {}),
  });
}

const byId = <T extends { id: string }>(nodes: readonly T[], local: string): T | undefined =>
  nodes.find((candidate) => candidate.id === id(local));

describe('W-184: methods on the Code Map', () => {
  it('puts a Go receiver method on the map as a Function, named by its struct and the interfaces it implements', async () => {
    const { nodes } = await productionMap();
    const create = byId(nodes, 'internal.usecase.repo.circle.Create');
    assert.ok(create, 'the method is a map Node');
    assert.equal(create.kind, 'Function');
    assert.equal(create.name, 'Create');
    assert.equal(create.complexity, 4);
    assert.deepEqual(create.memberOf, {
      id: id('internal.usecase.repo.circle.CircleRepository'),
      name: 'CircleRepository',
      implements: [id('internal.usecase.CircleRepository')],
    });
    assert.equal(nodeDisplayName(create), 'CircleRepository.Create');
  });

  it('keeps the calls into and out of a method on the map', async () => {
    const { edges } = await productionMap();
    const calls = edges.filter((candidate) => candidate.kind === 'CALLS').map(({ source, target }) => [source, target]);
    assert.deepEqual(calls, [
      [id('internal.controller.http.v1.createCircle'), id('internal.usecase.repo.circle.Create')],
      [id('internal.usecase.repo.circle.Create'), id('internal.usecase.repo.media.Create')],
    ]);
  });

  it('names an interface method by its interface, and claims nothing it implements', async () => {
    const { nodes } = await productionMap();
    const declared = byId(nodes, 'internal.usecase.CircleRepository.Create');
    assert.deepEqual(declared?.memberOf, { id: id('internal.usecase.CircleRepository'), name: 'CircleRepository' });
  });

  it('keeps the bare name of a method whose parent_class matches none of its defining types', async () => {
    const { nodes } = await productionMap();
    const ambiguous = byId(nodes, 'internal.usecase.repo.media.Create');
    assert.ok(ambiguous, 'still a map Node');
    assert.equal(ambiguous.memberOf, undefined);
    assert.equal(nodeDisplayName(ambiguous), 'Create');
  });

  it('gives a TypeScript class method its test, and its similar method named by its class', async () => {
    const { nodes } = await productionMap();
    const record = byId(nodes, 'src.billing.Ledger.record');
    assert.equal(record && nodeDisplayName(record), 'Ledger.record');
    assert.deepEqual(record?.testedBy?.tests.map((test) => test.file), ['src/billing.test.ts']);
    assert.deepEqual(
      record?.similarTo?.map((similar) => [similar.id, similar.name]),
      [[id('src.invoice.Invoice.addLine'), 'Invoice.addLine']],
    );
  });

  it('leaves classes and structs themselves off the map', async () => {
    const { nodes } = await productionMap();
    assert.equal(byId(nodes, 'src.billing.Ledger'), undefined);
    assert.equal(byId(nodes, 'internal.usecase.repo.circle.CircleRepository'), undefined);
  });

  it('still maps every method, with bare names, when the backend rejects the defining-type query', async () => {
    const { nodes, edges } = await productionMap((query) => query.includes('DEFINES_METHOD'));
    const methods = ['internal.usecase.repo.circle.Create', 'src.billing.Ledger.record'].map((local) => byId(nodes, local));
    assert.deepEqual(
      methods.map((method) => method && nodeDisplayName(method)),
      ['Create', 'record'],
    );
    assert.equal(edges.length > 0, true);
  });
});
