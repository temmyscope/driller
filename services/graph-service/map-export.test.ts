/**
 * W-148: main asks the Graph Service for the Code Map as Markdown
 * (`graphService:exportMapMarkdown`), to save where the engineer chooses. It
 * is the whole-scope map the Code Map shows at "all", with each Node's
 * summary state as of now, not as of the last fetch.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`); nothing on its
 * import graph is imported statically here.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { fetchMap, makeFixtureProject, posted, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
let records: typeof import('./node-record-store') | undefined;

before(async () => {
  await startIndexTs(PROJECT);
  records = await import('./node-record-store');
});
after(() => removeHarnessTempDirs());

let nextRequestId = 500;
async function exportMap(projectPath: string): Promise<{ status: string; markdown?: string; projectName?: string; message?: string }> {
  const requestId = (nextRequestId += 1);
  const from = posted.length;
  send({ type: 'graphService:exportMapMarkdown', projectPath, requestId });
  const reply = await waitFor(
    () => posted.slice(from).find((message) => message.type === 'graphService:exportMapMarkdownResult' && message.requestId === requestId),
    'an exportMapMarkdownResult',
  );
  return reply.result as { status: string; markdown?: string; projectName?: string; message?: string };
}

describe('W-148: the Code Map as Markdown, from the Graph Service', () => {
  it('the map on screen at "all": every Node of it, under its file', async () => {
    const map = await fetchMap();
    const nodes = map.nodes as { id: string; name: string; file: string }[];
    const result = await exportMap(PROJECT);
    assert.equal(result.status, 'ok');
    assert.equal(result.projectName, path.basename(PROJECT));
    assert.match(result.markdown!, new RegExp(`^# Code Map: ${path.basename(PROJECT)}\n`));
    assert.match(result.markdown!, new RegExp(` ${nodes.length} Nodes in `));
    for (const node of nodes) {
      assert.ok(result.markdown!.includes(`## ${node.file}`), node.file);
    }
  });

  it('a summary written since the last fetch is in the export', async () => {
    const map = await fetchMap();
    const node = (map.nodes as { id: string; name: string }[])[0]!;
    records!.mergeNodeRecord(node.id, { summary: { text: 'Written after the fetch.', model: 'test', generatedAt: '2026-11-23T10:00:00.000Z' } });
    const result = await exportMap(PROJECT);
    assert.match(result.markdown!, /Written after the fetch\./);
  });

  it('another project than the one indexed is refused, never exported', async () => {
    const result = await exportMap('/somewhere/else');
    assert.deepEqual(result, { status: 'error', message: 'The requested project is not the currently active project.' });
  });
});
