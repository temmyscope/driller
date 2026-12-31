/**
 * W-188: codebase-memory-mcp links a name in one file to a function of the
 * same name in another without checking that the file can reach it, so
 * `error.code` "uses" a function called `code`. Every test writes a small
 * project to disk, gives the edges the backend would record between its
 * files, and checks which ones the map keeps.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { dropUnimportedNameMatches, type NameMatchEdge } from './name-matched-edges';

const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'driller-name-matched-'));
  roots.push(root);
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  return root;
}

/** A Node id the way these tests write it: `file#name`. */
const at = (file: string, name: string) => `${file}#${name}`;

/** A USAGE edge the backend matched by name, from `from` to `to` (`file#name` each). */
const usage = (from: string, to: string): NameMatchEdge => ({ source: from, target: to, kind: 'USAGE', byName: true });

/** The edges kept, as `source -> target`, after the filter runs over `files` with `edges`. */
async function kept(files: Record<string, string>, edges: NameMatchEdge[]): Promise<string[]> {
  const root = project(files);
  const ids = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  const nodes = [...ids].map((id) => ({ id, file: id.slice(0, id.indexOf('#')) }));
  const result = await dropUnimportedNameMatches(nodes, edges, root);
  return result.edges.map((edge) => `${edge.source} -> ${edge.target}`);
}

const FORMAT = `export function code(text: string) { return '\`' + text + '\`'; }\n`;

describe('W-188: name-matched links the source file cannot reach', () => {
  it('drops a property read that only shares its name with a function in another file', async () => {
    const edges = [usage(at('src/fs.ts', 'readText'), at('src/format.ts', 'code'))];
    const result = await kept(
      {
        'src/format.ts': FORMAT,
        'src/fs.ts': `export function readText(error: NodeJS.ErrnoException) {\n  if (error.code === 'ENOENT') return '';\n  throw error;\n}\n`,
      },
      edges,
    );
    assert.deepEqual(result, []);
  });

  it('drops a name-matched CALLS edge the same way', async () => {
    const edges: NameMatchEdge[] = [{ source: at('src/log.ts', 'warn'), target: at('src/report.ts', 'report'), kind: 'CALLS', byName: true }];
    const result = await kept(
      {
        'src/report.ts': `export function report(line: string) { return line; }\n`,
        'src/log.ts': `export function warn(deps: { report(line: string): void }) {\n  deps.report('careful');\n}\n`,
      },
      edges,
    );
    assert.deepEqual(result, []);
  });

  it('keeps it when the file imports the function’s file, with or without its extension', async () => {
    const result = await kept(
      {
        'src/format.ts': FORMAT,
        'src/a.ts': `import { code } from './format';\nexport const a = () => code('a');\n`,
        'src/b.ts': `import { code } from './format.js';\nexport const b = () => code('b');\n`,
      },
      [usage(at('src/a.ts', 'a'), at('src/format.ts', 'code')), usage(at('src/b.ts', 'b'), at('src/format.ts', 'code'))],
    );
    assert.deepEqual(result, ['src/a.ts#a -> src/format.ts#code', 'src/b.ts#b -> src/format.ts#code']);
  });

  it('keeps it through a folder’s index that re-exports the file, by `export *` or by name', async () => {
    const result = await kept(
      {
        'src/lib/format.ts': FORMAT,
        'src/lib/index.ts': `export * from './format';\n`,
        'src/util/index.ts': `import { code } from '../lib/format';\nexport { code };\n`,
        'src/a.ts': `import { code } from './lib';\nexport const a = () => code('a');\n`,
        'src/b.ts': `import { code } from './util';\nexport const b = () => code('b');\n`,
      },
      [usage(at('src/a.ts', 'a'), at('src/lib/format.ts', 'code')), usage(at('src/b.ts', 'b'), at('src/lib/format.ts', 'code'))],
    );
    assert.deepEqual(result, ['src/a.ts#a -> src/lib/format.ts#code', 'src/b.ts#b -> src/lib/format.ts#code']);
  });

  it('does not count what a file it imports itself imports', async () => {
    const result = await kept(
      {
        'src/format.ts': FORMAT,
        'src/render.ts': `import { code } from './format';\nexport const render = (text: string) => code(text);\n`,
        'src/page.ts': `import { render } from './render';\nexport const page = (doc: { code: string }) => render(doc.code);\n`,
      },
      [usage(at('src/page.ts', 'page'), at('src/format.ts', 'code'))],
    );
    assert.deepEqual(result, []);
  });

  it('keeps a type imported with `import type`', async () => {
    const result = await kept(
      {
        'src/config.ts': `export interface Config { port: number }\n`,
        'src/server.ts': `import type { Config } from './config';\nexport function listen(config: Config) { return config.port; }\n`,
      },
      [usage(at('src/server.ts', 'listen'), at('src/config.ts', 'Config'))],
    );
    assert.deepEqual(result, ['src/server.ts#listen -> src/config.ts#Config']);
  });

  it('keeps it when the file loads the function’s file with `require` or `import()`', async () => {
    const result = await kept(
      {
        'src/format.js': `exports.code = (text) => '\`' + text + '\`';\n`,
        'src/a.js': `const { code } = require('./format');\nexports.a = () => code('a');\n`,
        'src/b.ts': `export async function b() { const { code } = await import('./format.js'); return code('b'); }\n`,
      },
      [usage(at('src/a.js', 'a'), at('src/format.js', 'code')), usage(at('src/b.ts', 'b'), at('src/format.js', 'code'))],
    );
    assert.deepEqual(result, ['src/a.js#a -> src/format.js#code', 'src/b.ts#b -> src/format.js#code']);
  });

  it('keeps it through a tsconfig path alias', async () => {
    const result = await kept(
      {
        'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
        'src/format.ts': FORMAT,
        'src/pages/a.ts': `import { code } from '@/format';\nexport const a = () => code('a');\n`,
      },
      [usage(at('src/pages/a.ts', 'a'), at('src/format.ts', 'code'))],
    );
    assert.deepEqual(result, ['src/pages/a.ts#a -> src/format.ts#code']);
  });

  it('keeps it when the file imports another package of the same repository, installed or not, and drops a link into one it does not import', async () => {
    const result = await kept(
      {
        'package.json': JSON.stringify({ name: 'acme', workspaces: ['packages/*'] }),
        'packages/shared/package.json': JSON.stringify({ name: '@acme/shared', main: 'src/index.ts' }),
        'packages/shared/src/format.ts': FORMAT,
        'packages/shared/src/index.ts': `export * from './format';\n`,
        'packages/app/package.json': JSON.stringify({ name: '@acme/app', dependencies: { '@acme/shared': 'workspace:*' } }),
        'packages/other/package.json': JSON.stringify({ name: '@acme/other' }),
        'packages/other/src/report.ts': `export function report(line: string) { return line; }\n`,
        'packages/app/src/a.ts': `import { code } from '@acme/shared';\nexport const a = (log: { report(): void }) => { log.report(); return code('a'); };\n`,
      },
      [
        usage(at('packages/app/src/a.ts', 'a'), at('packages/shared/src/format.ts', 'code')),
        usage(at('packages/app/src/a.ts', 'a'), at('packages/other/src/report.ts', 'report')),
      ],
    );
    assert.deepEqual(result, ['packages/app/src/a.ts#a -> packages/shared/src/format.ts#code']);
  });

  it('keeps every link it cannot judge: same file, another language, a global script, an unread file, an import it cannot follow', async () => {
    const edges = [
      usage(at('src/fs.ts', 'readText'), at('src/fs.ts', 'code')),
      usage(at('src/fs.ts', 'readText'), at('tools/format.py', 'code')),
      usage(at('src/fs.ts', 'readText'), at('public/globals.js', 'code')),
      usage(at('src/missing.ts', 'gone'), at('src/format.ts', 'code')),
      usage(at('src/aliased.ts', 'viaBundler'), at('src/format.ts', 'code')),
    ];
    const result = await kept(
      {
        'src/format.ts': FORMAT,
        'src/fs.ts': `export function readText(error: { code: string }) { return error.code; }\nfunction code() {}\n`,
        'tools/format.py': `def code(text):\n    return text\n`,
        'public/globals.js': `function code(text) { return text; }\n`,
        'src/aliased.ts': `import { thing } from '~app/thing';\nexport const viaBundler = () => thing;\n`,
      },
      edges,
    );
    assert.equal(result.length, edges.length);
  });

  it('keeps a link the backend resolved through an import, and returns plain edges', async () => {
    const root = project({ 'src/format.ts': FORMAT, 'src/fs.ts': `export const readText = () => 1;\n` });
    const resolved: NameMatchEdge = { source: at('src/fs.ts', 'readText'), target: at('src/format.ts', 'code'), kind: 'CALLS' };
    const nodes = [
      { id: resolved.source, file: 'src/fs.ts' },
      { id: resolved.target, file: 'src/format.ts' },
    ];
    const result = await dropUnimportedNameMatches(nodes, [resolved, usage(resolved.source, resolved.target)], root);
    assert.deepEqual(result.edges, [{ source: resolved.source, target: resolved.target, kind: 'CALLS' }]);
    assert.equal(result.dropped, 1);
  });
});
