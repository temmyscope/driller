/**
 * W-188: the Code Map's edges say which ones the backend matched by name
 * alone, read from each edge's `strategy` the way codebase-memory-mcp 0.10.8
 * prints it (`-` when an edge has none, as every `USAGE` edge does).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runCodeMapQueries, type QueryGraphClient } from './mcp-client';

const text = (body: string) => ({ content: [{ type: 'text', text: body }] });

const NODES = text(
  'rows: 2  (cols: id name file startLine endLine kind complexity cognitive isTest)\n' +
    '  p.a.f f src/a.ts "1" "5" Function "1" "0" "false"\n' +
    '  p.b.g g src/b.ts "1" "5" Function "1" "0" "false"\n' +
    'total: 2\n',
);
const FILES = text('rows: 0  (cols: file changeCount)\ntotal: 0\n');

async function edgesFrom(rows: string[]) {
  const edges = text(`rows: ${rows.length}  (cols: source target kind strategy)\n${rows.map((row) => `  ${row}\n`).join('')}total: ${rows.length}\n`);
  const client = {
    callTool: async ({ arguments: args }: { arguments?: Record<string, unknown> }) => {
      const query = String(args?.query);
      if (query.includes('[r:CALLS|USAGE]')) return edges;
      if (query.startsWith('MATCH (f:File)')) return FILES;
      if (query.includes('DEFINES_METHOD')) return text('rows: 0  (cols: method type)\ntotal: 0\n');
      return NODES;
    },
  } as unknown as QueryGraphClient;
  return (await runCodeMapQueries(client, 'p', {})).edges;
}

describe('W-188: name-matched edges, as fetched', () => {
  it('marks every USAGE edge, which says nothing of how it matched', async () => {
    assert.deepEqual(await edgesFrom(['p.a.f p.b.g USAGE -']), [{ source: 'p.a.f', target: 'p.b.g', kind: 'USAGE', byName: true }]);
  });

  it('marks a CALLS edge resolved by name, and leaves one resolved through an import, a route or nothing said', async () => {
    const edges = await edgesFrom([
      'p.a.f p.b.g CALLS unique_name',
      'p.a.f p.b.g CALLS suffix_match',
      'p.a.f p.b.g CALLS callee_suffix',
      'p.a.f p.b.g CALLS import_map',
      'p.a.f p.b.g CALLS lsp_ts_import',
      'p.a.f p.b.g CALLS -',
    ]);
    assert.deepEqual(
      edges.map((edge) => edge.byName === true),
      [true, true, true, false, false, false],
    );
  });

  it('leaves a USAGE edge unmarked if the backend ever says it resolved it through an import', async () => {
    assert.deepEqual(await edgesFrom(['p.a.f p.b.g USAGE import_map']), [{ source: 'p.a.f', target: 'p.b.g', kind: 'USAGE' }]);
  });
});
