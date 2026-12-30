/**
 * W-186: a Node's package uses reach the map's reply and an agent's
 * `lookup_node` alike, with and without a section, through the real
 * `index.ts` and the real registered tool. The backend's fixture says
 * nothing about packages; only the file on disk does.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { fetchMap, getters, makeFixtureProject, removeHarnessTempDirs, send, startIndexTs, trace } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
let mcp: typeof import('./mcp-server') | undefined;

after(removeHarnessTempDirs);
before(async () => {
  // The fixture's backend has `w3` at web/b.ts:1-4, and `s1`, `s2` at api/server.ts:1-4 and 5-10.
  writeFileSync(
    path.join(PROJECT, 'web/b.ts'),
    "export function w3(file: string) {\n  const { readFile } = require('node:fs/promises');\n  return readFile(file);\n}\n",
  );
  writeFileSync(path.join(PROJECT, 'api/server.ts'), "import { z } from 'zod';\nexport const s1 = (\n");
  await startIndexTs(PROJECT);
  mcp = await import('./mcp-server');
});

type Lookup = { description: string; call: (args: Record<string, unknown>) => Promise<CodeMapNode> };

function lookupNode(): Lookup {
  assert.ok(mcp);
  const live = getters();
  type Params = Parameters<typeof mcp.registerLookupNodeTool>;
  let registered: { description: string; handler: (args: Record<string, unknown>) => Promise<{ content: { text: string }[] }> } | undefined;
  mcp.registerLookupNodeTool(
    {
      registerTool: (_name: string, config: { description: string }, handler: never) => {
        registered = { description: config.description, handler };
      },
    } as unknown as Params[0],
    live.getNodes as Params[1],
    live.derive as Params[2],
    live.getFolded as Params[3],
    live.getFoldedTypes as Params[4],
    live.getSectionCodeMap as Params[5],
  );
  const { description, handler } = registered!;
  return {
    description,
    call: async (args) => (JSON.parse((await handler(args)).content[0]!.text) as { node: CodeMapNode }).node,
  };
}

const W3_USES = [{ name: 'readFile', imported: 'readFile', from: 'node:fs/promises' }];

describe('W-186: package uses on the map and for agents', () => {
  it("the map's reply and lookup_node name what the Node's file imports, in the whole scope and in a section", async () => {
    send({ type: 'graphService:scopeChanged', path: PROJECT, includedPaths: ['web', 'api'] });
    const onMap = ((await fetchMap()).nodes as CodeMapNode[]).find((node) => node.id === 'w3');
    assert.deepEqual(onMap?.packageUses, W3_USES);
    assert.deepEqual((await lookupNode().call({ nodeId: 'w3' })).packageUses, W3_USES);
    assert.deepEqual((await lookupNode().call({ nodeId: 'w3', section: 'web' })).packageUses, W3_USES);
  });

  it('a file that does not parse is said to be unread, never shown as using nothing', async () => {
    await fetchMap();
    const node = await lookupNode().call({ nodeId: 's1' });
    assert.equal(node.packageUses, undefined);
    assert.equal(node.packageUsesUnread, 'syntax-error');
  });

  it('a package use is not a callee: Path Trace and the blast radius are the backend edges alone', async () => {
    const reply = await fetchMap();
    const edges = reply.edges as { source: string; target: string }[];
    assert.equal(edges.some((edge) => edge.source === 'w3'), false, 'the fixture gives w3 no outgoing edge');
    const traced = (await trace(PROJECT, 'w3')) as { status: string; path: string[] };
    assert.deepEqual([traced.status, traced.path], ['found', ['w3']]);
  });

  it('the tool says what the list is, how far to trust it, and what its absence means', () => {
    assert.equal(mcp!.MCP_SERVER_VERSION, '1.24.0');
    const { description } = lookupNode();
    assert.match(description, /'packageUses', when present, lists the names this Node's own lines use that its file imports from a package/);
    assert.match(description, /read from the source file's imports, not from the index: a heuristic, never an edge/);
    assert.match(description, /JavaScript and TypeScript only/);
    assert.match(description, /'packageUsesUnread', when present, says why/);
    assert.match(description, /absent 'packageUses' is NOT proof the Node uses no package/);
  });
});
