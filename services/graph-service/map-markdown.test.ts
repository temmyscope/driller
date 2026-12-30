/**
 * W-148 (founder decision 2026-11-20): the Code Map, exported as a Markdown
 * file an engineer can commit beside the code. Being tracked in git is the
 * point, so the same map must always export the same text — files and Nodes
 * in a fixed order, no timestamp — and a diff of two exports shows only what
 * changed in the code or its summaries.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { CodeMapEdge, CodeMapNode } from '@driller/ipc-contracts';

import { codeMapMarkdown } from './map-markdown';

function fn(file: string, name: string, startLine: number, endLine: number, extra: Partial<CodeMapNode> = {}): CodeMapNode {
  return { id: `${file}::${name}`, name, file, startLine, endLine, kind: 'Function', summaryStatus: 'pending', riskSignals: [], ...extra } as CodeMapNode;
}
const calls = (source: CodeMapNode, target: CodeMapNode): CodeMapEdge => ({ source: source.id, target: target.id, kind: 'CALLS' }) as CodeMapEdge;

const handle = fn('api/handler.ts', 'handleRequest', 3, 9, { summaryStatus: 'ready', summary: 'Routes an incoming request to its handler.' });
const validate = fn('api/validate.ts', 'validate', 1, 4, { summaryStatus: 'ready', summary: 'Checks an order before it is saved.', stale: true });
const render = fn('web/render.ts', 'render', 2, 8);
const layout = fn('web/render.ts', 'layout', 10, 14, { summaryStatus: 'coverage-gap' });
const usesValidate: CodeMapEdge = { source: render.id, target: validate.id, kind: 'USAGE' } as CodeMapEdge;

const EXPECTED = `# Code Map: shop

Exported by driller from its index of this repository: 4 Nodes in 3 files, 3 calls between them. Each summary is one line written by a model; one marked "may be stale" was written before its code last changed.

## api/handler.ts

- **\`handleRequest\`** (Function, lines 3–9): Routes an incoming request to its handler.
  - Calls: \`render\` (web/render.ts), \`validate\` (api/validate.ts)

## api/validate.ts

- **\`validate\`** (Function, lines 1–4): Checks an order before it is saved. *(may be stale)*
  - Called by: \`handleRequest\` (api/handler.ts)

## web/render.ts

- **\`render\`** (Function, lines 2–8): *No summary yet.*
  - Calls: \`layout\`
  - Called by: \`handleRequest\` (api/handler.ts)
- **\`layout\`** (Function, lines 10–14): *Not summarized: this file was only partly indexed.*
  - Called by: \`render\`
`;

describe('W-148: the Code Map as Markdown', () => {
  it('lists every file, its Nodes with their summaries, and who calls whom', () => {
    const markdown = codeMapMarkdown({
      projectName: 'shop',
      nodes: [layout, render, validate, handle],
      edges: [calls(handle, validate), calls(handle, render), calls(render, layout), usesValidate],
    });
    assert.equal(markdown, EXPECTED);
  });

  it('W-185: a third-party Node is exported as third-party code, never as "no summary yet"', () => {
    const parse = fn('third_party/md/parse.ts', 'parse', 1, 30, { summaryStatus: 'third-party', thirdParty: true });
    const markdown = codeMapMarkdown({ projectName: 'shop', nodes: [render, parse], edges: [calls(render, parse)] });
    assert.ok(
      markdown.includes(
        '## third_party/md/parse.ts\n\n- **`parse`** (Function, lines 1–30): *Third-party implementation: not summarized.*\n  - Called by: `render` (web/render.ts)\n',
      ),
      markdown,
    );
  });

  it('the same map in any order exports the same text, so a commit diffs only real change', () => {
    const one = codeMapMarkdown({ projectName: 'shop', nodes: [handle, validate, render, layout], edges: [calls(render, layout), calls(handle, render), calls(handle, validate)] });
    const two = codeMapMarkdown({ projectName: 'shop', nodes: [layout, render, validate, handle], edges: [calls(handle, validate), calls(handle, render), calls(render, layout)] });
    assert.equal(one, two);
  });

  it('a summary written since shows up as a one-line change', () => {
    const before = codeMapMarkdown({ projectName: 'shop', nodes: [render], edges: [] });
    const after = codeMapMarkdown({ projectName: 'shop', nodes: [{ ...render, summaryStatus: 'ready', summary: 'Draws the order page.' }], edges: [] });
    const changed = after.split('\n').filter((line, i) => line !== before.split('\n')[i]);
    assert.deepEqual(changed, ['- **`render`** (Function, lines 2–8): Draws the order page.']);
  });

  it('a name with a backtick, or a repeated call, does not break the Markdown', () => {
    const odd = fn('src/odd.ts', 'a`b', 1, 2);
    const markdown = codeMapMarkdown({ projectName: 'shop', nodes: [odd, handle], edges: [calls(handle, odd), calls(handle, odd)] });
    assert.match(markdown, /- \*\*`` a`b ``\*\*/);
    assert.match(markdown, /Calls: `` a`b `` \(src\/odd\.ts\)\n/, 'listed once');
  });

  it('an empty map says so rather than exporting nothing', () => {
    assert.match(codeMapMarkdown({ projectName: 'shop', nodes: [], edges: [] }), /0 Nodes in 0 files/);
  });
});
