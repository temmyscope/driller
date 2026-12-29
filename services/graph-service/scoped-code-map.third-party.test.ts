/**
 * W-185: a third-party boundary Node in the scoped map. Vendored code lives
 * in its own folder (`third_party/`), which is rarely an allowlist section,
 * so a boundary Node follows the project code that calls it into a section
 * or an indexing scope; otherwise the call would vanish again the moment a
 * section is picked.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CodeMapEdge } from '@driller/graph-contracts';

import type { CodeMapNodeWithSignalSources, FetchCodeMapOptions } from './mcp-client';
import { joinHotspotChangeCounts } from './mcp-client';
import type { NodeRecord } from './node-record-store';
import { fetchProductionCodeMap } from './production-code-map';
import { buildScopedCodeMap, keepFileForScope, keepFileForSection, type RawCodeMap } from './scoped-code-map';

const ROOT = '/home/u/shop';
const noRecords = (): NodeRecord | undefined => undefined;

function fn(id: string, file: string, extra: Partial<CodeMapNodeWithSignalSources> = {}): CodeMapNodeWithSignalSources {
  return { id, name: id, file: `${ROOT}/${file}`, startLine: 1, endLine: 9, kind: 'Function', summaryStatus: 'pending', riskSignals: [], ...extra };
}

const NODES = [
  fn('web.render', 'web/render.ts', { complexity: 4 }),
  fn('web.format', 'web/format.ts', { complexity: 2 }),
  fn('api.handle', 'api/handle.ts', { complexity: 6 }),
  fn('api.store', 'api/store.ts', { complexity: 3 }),
  fn('md.parse', 'third_party/md/parse.ts', { complexity: 40, cognitiveComplexity: 55 }),
  fn('md.lex', 'third_party/md/lex.ts', { complexity: 30 }),
  fn('gz.inflate', 'third_party/gz/inflate.ts', { complexity: 25 }),
];
const EDGES: CodeMapEdge[] = [
  { source: 'web.render', target: 'web.format', kind: 'CALLS' },
  { source: 'web.render', target: 'md.parse', kind: 'CALLS' },
  { source: 'api.handle', target: 'api.store', kind: 'CALLS' },
  { source: 'api.handle', target: 'md.parse', kind: 'CALLS' },
  { source: 'api.store', target: 'gz.inflate', kind: 'CALLS' },
  { source: 'md.parse', target: 'md.lex', kind: 'CALLS' },
];

async function raw(): Promise<RawCodeMap> {
  const fetched = await fetchProductionCodeMap('shop', ROOT, 'test', {
    fetch: async (_project: string, _timeoutMs?: number, options?: FetchCodeMapOptions) => ({
      nodes: joinHotspotChangeCounts(NODES, [], options?.excludeFile),
      edges: EDGES,
    }),
  });
  return { projectRoot: ROOT, fetched, coverage: undefined, coverageGapFiles: new Set() };
}

const ids = (nodes: readonly { id: string }[]) => nodes.map((node) => node.id);
const edgeList = (edges: readonly CodeMapEdge[]) => edges.map((edge) => `${edge.source}->${edge.target}`);

describe('W-185: third-party boundary Nodes in a scoped map', () => {
  const allowlist = ['web', 'api'];

  it('a section keeps the third-party Nodes its own code calls, and only those', async () => {
    const map = await raw();
    const web = buildScopedCodeMap(map, keepFileForSection('web', allowlist), noRecords);
    assert.deepEqual(ids(web.nodes), ['web.render', 'web.format', 'md.parse']);
    assert.deepEqual(edgeList(web.edges), ['web.render->web.format', 'web.render->md.parse']);
    const api = buildScopedCodeMap(map, keepFileForSection('api', allowlist), noRecords);
    assert.deepEqual(ids(api.nodes), ['api.handle', 'api.store', 'md.parse', 'gz.inflate']);
    assert.deepEqual(edgeList(api.edges), ['api.handle->api.store', 'api.handle->md.parse', 'api.store->gz.inflate']);
  });

  it('the indexing scope keeps them too, though third_party/ is not in it', async () => {
    const map = await raw();
    const scoped = buildScopedCodeMap(map, keepFileForScope(['web']), noRecords);
    assert.deepEqual(ids(scoped.nodes), ['web.render', 'web.format', 'md.parse']);
  });

  it("every caller's third-party callees are Nodes of the same scoped map", async () => {
    const map = await raw();
    for (const section of allowlist) {
      const scoped = buildScopedCodeMap(map, keepFileForSection(section, allowlist), noRecords);
      const onMap = new Set(ids(scoped.nodes));
      for (const node of scoped.nodes) {
        for (const call of node.thirdPartyCalls ?? []) {
          assert.ok(onMap.has(call.id), `${node.id} names ${call.id}, which ${section}'s map lacks`);
        }
      }
    }
  });

  it('a third-party Node a section does not call stays out of it', async () => {
    const map = await raw();
    const web = buildScopedCodeMap(map, keepFileForSection('web', allowlist), noRecords);
    assert.equal(web.nodes.some((node) => node.id === 'gz.inflate'), false);
    assert.equal(web.nodes.some((node) => node.id === 'md.lex'), false);
  });
});
