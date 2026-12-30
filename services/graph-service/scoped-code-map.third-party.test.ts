/**
 * W-185: a third-party boundary Node in the scoped map. Vendored code lives
 * in its own folder (`third_party/`), which is rarely an allowlist section,
 * so a boundary Node follows the project code that calls it into a section
 * or an indexing scope; otherwise the call would vanish again the moment a
 * section is picked.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import type { CodeMapEdge } from '@driller/graph-contracts';

import type { CodeMapNodeWithSignalSources, FetchCodeMapOptions } from './mcp-client';
import { joinHotspotChangeCounts } from './mcp-client';
import type { NodeRecord } from './node-record-store';
import { fetchProductionCodeMap } from './production-code-map';
import { buildScopedCodeMap, keepFileForScope, keepFileForSection, type RawCodeMap } from './scoped-code-map';
import { generateJudgments } from './judgment-generator';
import { deriveLiveNode } from './live-node';
import { generateSummaries } from './summary-generator';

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

/** Change counts per file: the vendor file changes most (it is re-vendored often). */
const HOTSPOT_ROWS = [
  { file: `${ROOT}/web/render.ts`, changeCount: 12 },
  { file: `${ROOT}/web/format.ts`, changeCount: 2 },
  { file: `${ROOT}/api/handle.ts`, changeCount: 3 },
  { file: `${ROOT}/api/store.ts`, changeCount: 1 },
  { file: `${ROOT}/third_party/md/parse.ts`, changeCount: 80 },
];

async function raw(nodes = NODES, edges = EDGES): Promise<RawCodeMap> {
  const fetched = await fetchProductionCodeMap('shop', ROOT, 'test', {
    fetch: async (_project: string, _timeoutMs?: number, options?: FetchCodeMapOptions) => ({
      nodes: joinHotspotChangeCounts(nodes, HOTSPOT_ROWS, options?.excludeFile),
      edges,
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

describe('W-185: a third-party Node is not summarized and carries no risk signals', () => {
  const summarized = { summary: { text: 'Parses Markdown.', model: 'm', generatedAt: '2026-12-01T00:00:00.000Z' } };

  it("is 'third-party', never pending, even with a summary on record from before it was vendor code", async () => {
    const map = buildScopedCodeMap(await raw(), keepFileForScope([]), (id) => (id === 'md.parse' ? summarized : undefined));
    const parse = map.nodes.find((node) => node.id === 'md.parse')!;
    assert.equal(parse.summaryStatus, 'third-party');
    assert.equal(parse.summary, undefined);
    assert.equal(map.nodes.find((node) => node.id === 'web.render')?.summaryStatus, 'pending');
  });

  it('has no risk signals, however complex or often changed its code is', async () => {
    const map = buildScopedCodeMap(await raw(), keepFileForScope([]), noRecords);
    assert.deepEqual(map.nodes.find((node) => node.id === 'md.parse')?.riskSignals, []);
    assert.deepEqual(map.nodes.find((node) => node.id === 'gz.inflate')?.riskSignals, []);
  });

  it("leaves the project's own severity cuts as if the vendor code were not there", async () => {
    const own = (id: string) => !id.startsWith('md.') && !id.startsWith('gz.');
    const ratings = (map: ReturnType<typeof buildScopedCodeMap>) =>
      Object.fromEntries(
        map.nodes
          .filter((node) => own(node.id))
          .map((node) => [
            node.id,
            node.riskSignals.flatMap((signal) =>
              signal.family === 'deterministic' && signal.type !== 'blast-radius' ? [[signal.type, signal.severity]] : [],
            ),
          ]),
      );
    const withVendor = buildScopedCodeMap(await raw(), keepFileForScope([]), noRecords);
    const withoutVendor = buildScopedCodeMap(
      await raw(
        NODES.filter((node) => own(node.id)),
        EDGES.filter((edge) => own(edge.source) && own(edge.target)),
      ),
      keepFileForScope([]),
      noRecords,
    );
    assert.deepEqual(ratings(withVendor), ratings(withoutVendor));
    // Not vacuous: the project's busiest file is still rated severe.
    assert.deepEqual(ratings(withVendor)['web.render'], [
      ['complexity', 'moderate'],
      ['hotspot', 'severe'],
    ]);
  });

  it('nor does LLM-judgment generation', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'driller-third-party-judge-'));
    after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(path.join(root, 'src'), { recursive: true });
    mkdirSync(path.join(root, 'extern', 'md'), { recursive: true });
    writeFileSync(path.join(root, 'src', 'render.ts'), 'export function render(t) {\n  return parse(t);\n}\n');
    writeFileSync(path.join(root, 'extern', 'md', 'parse.ts'), 'export function parse(t) {\n  return t;\n}\n');
    const fetched = await fetchProductionCodeMap('p', root, 'test', {
      fetch: async () => ({
        nodes: [
          { ...fn('judge.render', 'src/render.ts'), file: path.join(root, 'src/render.ts'), endLine: 3 },
          { ...fn('judge.parse', 'extern/md/parse.ts'), file: path.join(root, 'extern/md/parse.ts'), endLine: 3 },
        ],
        edges: [{ source: 'judge.render', target: 'judge.parse', kind: 'CALLS' }],
      }),
    });
    const judged: string[] = [];
    await generateJudgments({
      projectRoot: root,
      nodes: fetched.nodes,
      coverageGapFiles: new Set<string>(),
      modelName: 'test-model',
      onProgress: () => {},
      isSuperseded: () => false,
      judge: async (node) => {
        judged.push(node.id);
        return { kind: 'degenerate', reason: 'empty' };
      },
    });
    assert.deepEqual(judged, ['judge.render']);
  });

  it("lookup_node's live view adds no stored judgment or finding to a third-party Node", async () => {
    const map = buildScopedCodeMap(await raw(), keepFileForScope([]), noRecords);
    const parse = map.nodes.find((node) => node.id === 'md.parse')!;
    const live = deriveLiveNode(parse, {
      coverageGapFiles: new Set<string>(),
      getRecord: () => ({
        summary: { text: 'Parses Markdown.', model: 'm', generatedAt: '2026-12-01T00:00:00.000Z' },
        llmJudgment: { text: 'Unbounded recursion on nested lists.', model: 'm', generatedAt: '2026-12-01T00:00:00.000Z' },
      }),
    });
    assert.equal(live.summaryStatus, 'third-party');
    assert.equal(live.summary, undefined);
    assert.deepEqual(live.riskSignals, []);
    assert.equal(live.thirdParty, true);
  });

  it('summary generation never sends third-party code to the model', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'driller-third-party-'));
    after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(path.join(root, 'src'), { recursive: true });
    mkdirSync(path.join(root, 'third_party', 'md'), { recursive: true });
    writeFileSync(path.join(root, 'src', 'render.ts'), 'export function render(t) {\n  return parse(t);\n}\n');
    writeFileSync(path.join(root, 'third_party', 'md', 'parse.ts'), 'export function parse(t) {\n  return t;\n}\n');
    const fetched = await fetchProductionCodeMap('p', root, 'test', {
      fetch: async () => ({
        nodes: [
          { ...fn('src.render', 'src/render.ts'), file: path.join(root, 'src/render.ts'), endLine: 3 },
          { ...fn('md.parse', 'third_party/md/parse.ts'), file: path.join(root, 'third_party/md/parse.ts'), endLine: 3 },
        ],
        edges: [{ source: 'src.render', target: 'md.parse', kind: 'CALLS' }],
      }),
    });
    const sent: string[] = [];
    await generateSummaries({
      projectRoot: root,
      nodes: fetched.nodes,
      coverageGapFiles: new Set<string>(),
      modelName: 'test-model',
      onProgress: () => {},
      summarize: async (node) => {
        sent.push(node.id);
        return { kind: 'success', text: 'A summary.' };
      },
    });
    assert.deepEqual(sent, ['src.render']);
  });
});
