/**
 * W-186: the package names a Node's own lines use, read from its file's
 * imports. Every test writes a small project to disk, places a Node on one of
 * its functions the way the backend does (name, first and last line), and
 * reads what the Node says it uses.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { attachPackageUses, type PackageUsesNode } from './package-uses';

const roots: string[] = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Writes `files` as a project; a `package.json` declaring the usual packages unless one is given. */
function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'driller-package-uses-'));
  roots.push(root);
  const declared = {
    'package.json': JSON.stringify({ dependencies: { zod: '4', express: '5', react: '19', lodash: '4', 'framer-motion': '12' } }),
  };
  for (const [file, source] of Object.entries({ ...declared, ...files })) {
    mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  return root;
}

/** The Node the backend would record for the block starting at the line containing `opening`, to the first later line that closes it. */
function nodeAt(source: string, file: string, name: string, opening: string): PackageUsesNode {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line.includes(opening));
  assert.ok(start >= 0, `no line contains ${opening}`);
  const indent = /^\s*/.exec(lines[start]!)![0];
  const closing = lines.findIndex((line, i) => i > start && line.startsWith(`${indent}}`));
  const oneLine = !/[{(]\s*$/.test(lines[start]!);
  return { id: `${file}#${name}`, name, file, startLine: start + 1, endLine: (oneLine || closing < 0 ? start : closing) + 1 };
}

/** What `name` (declared on the line containing `opening`) says it uses, as `name<imported>@from`. */
async function usesIn(source: string, name: string, opening: string, file = 'src/app.ts', files: Record<string, string> = {}): Promise<string[]> {
  const root = project({ ...files, [file]: source });
  const [node] = await attachPackageUses([nodeAt(source, file, name, opening)], root);
  assert.equal(node!.packageUsesUnread, undefined, 'the file should have been read');
  return (node!.packageUses ?? []).map((use) => `${use.name}<${use.imported}>@${use.from}`);
}

describe('W-186: names imported from packages', () => {
  it('lists named, default, namespace and aliased imports by the name the code uses', async () => {
    const source = `import { z } from 'zod';
import express, { Router as makeRouter } from 'express';
import * as fs from 'node:fs';
import { default as React } from 'react';

export function start(raw: string) {
  const app = express();
  app.use(makeRouter());
  React.version;
  return z.string().parse(fs.readFileSync(raw, 'utf8'));
}
`;
    assert.deepEqual(await usesIn(source, 'start', 'function start'), [
      'express<default>@express',
      'makeRouter<Router>@express',
      'fs<*>@node:fs',
      'React<default>@react',
      'z<z>@zod',
    ]);
  });

  it("lists only what the Node's own lines use, once each", async () => {
    const source = `import { z } from 'zod';
import { join } from 'node:path';

function first() {
  return join('a', join('b', 'c'));
}

function second() {
  return z.string();
}
`;
    const root = project({ 'src/app.ts': source });
    const nodes = await attachPackageUses(
      [nodeAt(source, 'src/app.ts', 'first', 'function first'), nodeAt(source, 'src/app.ts', 'second', 'function second')],
      root,
    );
    assert.deepEqual(
      nodes.map((node) => node.packageUses),
      [[{ name: 'join', imported: 'join', from: 'node:path' }], [{ name: 'z', imported: 'z', from: 'zod' }]],
    );
  });

  it('a Node that uses no package carries no list, and nothing to explain', async () => {
    const source = `import { z } from 'zod';

export const schema = z.string();

export function add(a: number, b: number) {
  return a + b;
}
`;
    const root = project({ 'src/app.ts': source });
    const node = nodeAt(source, 'src/app.ts', 'add', 'function add');
    assert.deepEqual(await attachPackageUses([node], root), [node]);
  });

  it('reads require: whole module, destructured, renamed and one property', async () => {
    const source = `const fs = require('fs');
const { join, resolve: toAbsolute } = require('node:path');
const Router = require('express').Router;

function load(file) {
  Router();
  return fs.readFileSync(toAbsolute(join('.', file)));
}

module.exports = { load };
`;
    assert.deepEqual(await usesIn(source, 'load', 'function load', 'lib/load.cjs'), [
      'Router<Router>@express',
      'fs<*>@fs',
      'join<join>@node:path',
      'toAbsolute<resolve>@node:path',
    ]);
  });

  it('reads a require and a dynamic import written inside the Node itself', async () => {
    const source = `export async function lazy(file: string) {
  const { z } = await import('zod');
  const text = require('node:fs').readFileSync(file, 'utf8');
  await import('express');
  return z.string().parse(text);
}
`;
    assert.deepEqual(await usesIn(source, 'lazy', 'function lazy'), [
      "import('express')<*>@express",
      'readFileSync<readFileSync>@node:fs',
      'z<z>@zod',
    ]);
  });

  it('reads a TypeScript import-equals', async () => {
    const source = `import fs = require('node:fs');

export function read(file: string) {
  return fs.readFileSync(file);
}
`;
    assert.deepEqual(await usesIn(source, 'read', 'function read'), ['fs<*>@node:fs']);
  });

  it('counts a name passed as a value, extended, or used as a JSX element', async () => {
    const source = `import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { Component } from 'react';
import { motion } from 'framer-motion';

export function Panel() {
  const run = promisify(execFile);
  class Inner extends Component {}
  return (
    <motion.div onClick={() => run('ls')}>
      <Inner />
    </motion.div>
  );
}
`;
    assert.deepEqual(await usesIn(source, 'Panel', 'function Panel', 'src/Panel.tsx'), [
      'motion<motion>@framer-motion',
      'execFile<execFile>@node:child_process',
      'promisify<promisify>@node:util',
      'Component<Component>@react',
    ]);
  });
});

describe('W-186: what is not a use', () => {
  it('a type-only import, and an imported name written only as a type, are not calls', async () => {
    const source = `import type { Request } from 'express';
import type express from 'express';
import { type Response, Router } from 'express';
import { z } from 'zod';
import type * as React from 'react';

export function handle(req: Request, res: Response, router: Router, app?: express.Application): z.infer<typeof z> {
  const copy = req as unknown as Router;
  const list: Array<Router> = [];
  type Local = React.ReactNode;
  return undefined as never;
}
`;
    assert.deepEqual(await usesIn(source, 'handle', 'function handle'), []);
  });

  it('a class that only implements an imported name does not use it; one that extends it does', async () => {
    const source = `import { Component, PureComponent } from 'react';

export function make() {
  class A implements Component {}
  class B extends PureComponent<Component> {}
  return [A, B];
}
`;
    assert.deepEqual(await usesIn(source, 'make', 'function make'), ['PureComponent<PureComponent>@react']);
  });

  it('a name only in comments, strings, regexes or JSX text is not used', async () => {
    const source = `import { z } from 'zod';
import { join } from 'node:path';

export function Note() {
  // z.string() would check this; so would join()
  /* join('a', 'b') */
  const text = 'z.string()' + "join";
  const pattern = /join(z)/;
  return <p title="join">{text} z join {pattern.source}</p>;
}
`;
    assert.deepEqual(await usesIn(source, 'Note', 'function Note', 'src/Note.tsx'), []);
  });

  it("a property, key, attribute or method that only shares an imported name's spelling is not a use", async () => {
    const source = `import { join, resolve } from 'node:path';
import { motion } from 'framer-motion';

export function Row(parts: string[], other: { join: number }) {
  const { join: joined } = other;
  const made = { resolve: 1, join() { return joined; } };
  return <div motion="no">{parts.join(',')}{made.resolve}</div>;
}
`;
    assert.deepEqual(await usesIn(source, 'Row', 'function Row', 'src/Row.tsx'), []);
  });

  it('a shorthand property is a use, and so is a name inside a template string', async () => {
    const source = `import { join, sep } from 'node:path';

export function tools(file: string) {
  return { join, label: \`at \${sep}\${file}\` };
}
`;
    assert.deepEqual(await usesIn(source, 'tools', 'function tools'), ['join<join>@node:path', 'sep<sep>@node:path']);
  });

  it('a parameter, local variable, function or catch name that shadows an import is not the import', async () => {
    const source = `import { z } from 'zod';
import { join, sep, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';

export function shadowed(z: { string(): string }, { join }: { join: (a: string) => string }) {
  const sep = '/';
  function resolve() {
    return sep;
  }
  try {
    return z.string() + join('a') + resolve();
  } catch (readFile) {
    return String(readFile);
  }
}
`;
    assert.deepEqual(await usesIn(source, 'shadowed', 'function shadowed'), []);
  });

  it('shadowing ends with its scope: the import used after an inner block that reuses its name is still listed', async () => {
    const source = `import { join } from 'node:path';

export function mixed(parts: string[]) {
  for (const join of parts) {
    console.log(join);
  }
  return join(...parts);
}
`;
    assert.deepEqual(await usesIn(source, 'mixed', 'function mixed'), ['join<join>@node:path']);
  });

  it('shadowing holds for a name taken with require in a CommonJS file too', async () => {
    const source = `const { join } = require('path');
const fs = require('fs');

function a(join) {
  return join('x') + fs.sep;
}
`;
    assert.deepEqual(await usesIn(source, 'a', 'function a', 'lib/a.js'), ['fs<*>@fs']);
  });
});

describe('W-186: what counts as a package', () => {
  const uses = (specifier: string, files: Record<string, string> = {}, file = 'src/app.ts') => {
    const source = `import { thing } from '${specifier}';

export function run() {
  return thing();
}
`;
    return usesIn(source, 'run', 'function run', file, files);
  };

  it('Node built-ins are, with or without node:, and so is a subpath of a declared package', async () => {
    assert.deepEqual(await uses('node:test'), ['thing<thing>@node:test']);
    assert.deepEqual(await uses('fs/promises'), ['thing<thing>@fs/promises']);
    assert.deepEqual(await uses('lodash/fp'), ['thing<thing>@lodash/fp']);
  });

  it('relative, absolute and #internal imports are project code', async () => {
    for (const specifier of ['./util', '../lib/util', '.', '/opt/shared/util', '#internal/util']) {
      assert.deepEqual(await uses(specifier), [], specifier);
    }
  });

  it('a tsconfig path alias is project code, also when it is spelled like a package', async () => {
    const files = {
      'tsconfig.base.json': `{ // comments are allowed here
        "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"], "core/*": ["src/core/*"], "gone": ["src/deleted.ts"] } } }`,
      'tsconfig.json': '{ "extends": "./tsconfig.base.json" }',
      'src/core/thing.ts': 'export const thing = () => 1;',
    };
    assert.deepEqual(await uses('@/core/thing', files), []);
    assert.deepEqual(await uses('core/thing', files), []);
    assert.deepEqual(await uses('gone', files), [], 'an alias whose file is missing is still an alias');
    assert.deepEqual(await uses('zod', files), ['thing<thing>@zod']);
  });

  it('finds aliases kept in a referenced tsconfig, as Vite projects do, and in a jsconfig', async () => {
    const aliased = '{ "compilerOptions": { "paths": { "ui/*": ["./src/ui/*"] } } }';
    assert.deepEqual(
      await uses('ui/button', {
        'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }',
        'tsconfig.app.json': aliased,
      }),
      [],
    );
    assert.deepEqual(await uses('ui/button', { 'jsconfig.json': aliased }, 'src/app.js'), []);
  });

  it('a file found through baseUrl is project code', async () => {
    const files = {
      'tsconfig.json': '{ "compilerOptions": { "baseUrl": "src" } }',
      'src/components/button.tsx': 'export const thing = () => 1;',
    };
    assert.deepEqual(await uses('components/button', files), []);
  });

  it('another package of the same repository is project code, installed as a link or not', async () => {
    const files = {
      'package.json': JSON.stringify({ workspaces: ['packages/*'] }),
      'packages/core/package.json': JSON.stringify({ name: '@acme/core', main: 'index.ts' }),
      'packages/core/index.ts': 'export function thing() { return 1; }\n',
      'packages/web/package.json': JSON.stringify({ name: '@acme/web', dependencies: { '@acme/core': '*', '@acme/ui': 'workspace:*', zod: '4' } }),
    };
    assert.deepEqual(await uses('@acme/ui', files, 'packages/web/app.ts'), []);
    assert.deepEqual(await uses('zod', files, 'packages/web/app.ts'), ['thing<thing>@zod']);

    const source = "import { thing } from '@acme/core';\n\nexport function run() {\n  return thing();\n}\n";
    const root = project({ ...files, 'packages/web/app.ts': source });
    const run = nodeAt(source, 'packages/web/app.ts', 'run', 'function run');
    const core: PackageUsesNode = { id: 'core', name: 'thing', file: 'packages/core/index.ts', startLine: 1, endLine: 1 };
    // Not installed: the map's own files show the package is in the repository.
    assert.deepEqual(await attachPackageUses([run, core], root), [run, core]);
    mkdirSync(path.join(root, 'node_modules/@acme'), { recursive: true });
    symlinkSync(path.join(root, 'packages/core'), path.join(root, 'node_modules/@acme/core'), 'junction');
    assert.deepEqual(await attachPackageUses([run], root), [run]);
  });

  it('an undeclared package counts when it is installed; an unknown bare name is not guessed at', async () => {
    const installed = {
      'node_modules/hoisted/package.json': JSON.stringify({ name: 'hoisted', main: 'index.js' }),
      'node_modules/hoisted/index.js': 'exports.thing = () => 1;',
    };
    assert.deepEqual(await uses('hoisted', installed), ['thing<thing>@hoisted']);
    // Most likely a bundler's own alias: driller can't tell, so it claims nothing.
    assert.deepEqual(await uses('components/button'), []);
  });

  it('a project with no package.json at all takes a package-shaped name at its word', async () => {
    const source = "import { z } from 'zod';\n\nexport function run() {\n  return z.string();\n}\n";
    const root = project({ 'src/app.ts': source });
    rmSync(path.join(root, 'package.json'));
    const [node] = await attachPackageUses([nodeAt(source, 'src/app.ts', 'run', 'function run')], root);
    assert.deepEqual(node!.packageUses, [{ name: 'z', imported: 'z', from: 'zod' }]);
  });

  it('a relative import into a folder the backend never indexes is listed by its path in the project', async () => {
    assert.deepEqual(await uses('../vendor/md/parse.js'), ['thing<thing>@vendor/md/parse.js']);
    assert.deepEqual(await uses('./vendored/lex'), ['thing<thing>@src/vendored/lex']);
    // Indexed vendor code has its own third-party card (W-185).
    assert.deepEqual(await uses('../third_party/md/parse'), []);
  });
});

describe('W-186: a file that could not be read says so', () => {
  const source = `import { z } from 'zod';

export function check(raw: string) {
  return z.string().parse(raw);
}
`;
  const read = async (onDisk: string | undefined, node: PackageUsesNode) => {
    const root = project(onDisk === undefined ? {} : { [node.file]: onDisk });
    const [result] = await attachPackageUses([node], root);
    return { uses: result!.packageUses?.map((use) => use.name), unread: result!.packageUsesUnread };
  };
  const check = nodeAt(source, 'src/app.ts', 'check', 'function check');

  it('a missing file, and a path that leaves the project', async () => {
    assert.deepEqual(await read(undefined, check), { uses: undefined, unread: 'unreadable' });
    const root = project({ 'inner/keep.ts': '', 'outside.ts': source });
    const [outside] = await attachPackageUses([{ ...check, file: '../outside.ts' }], path.join(root, 'inner'));
    assert.equal(outside!.packageUsesUnread, 'unreadable');
    assert.equal(outside!.packageUses, undefined);
  });

  it('a file with a syntax error', async () => {
    assert.deepEqual(await read(source.replace('parse(raw);', 'parse(raw'), check), { uses: undefined, unread: 'syntax-error' });
  });

  it("a file edited since the index, so the function is no longer at its lines: never a neighbour's names", async () => {
    const edited = source.replace('export function', "export function other() {\n  return z.number();\n}\n\nexport function");
    assert.deepEqual(await read(edited, check), { uses: undefined, unread: 'not-located' });
  });

  it('a JavaScript file with JSX or type annotations is read, not reported as broken', async () => {
    const jsx = "import { motion } from 'framer-motion';\n\nexport function Card() {\n  return <motion.div />;\n}\n";
    assert.deepEqual(await read(jsx, nodeAt(jsx, 'src/Card.js', 'Card', 'function Card')), { uses: ['motion'], unread: undefined });
    const annotated = source.replace('raw: string', 'raw: string, strict?: boolean');
    assert.deepEqual(await read(annotated, nodeAt(annotated, 'src/check.js', 'check', 'function check')), { uses: ['z'], unread: undefined });
  });

  it('one bad file does not hide what the others use', async () => {
    const root = project({ 'src/app.ts': source, 'src/bad.ts': 'function (' });
    const nodes = await attachPackageUses([{ ...check, id: 'bad', file: 'src/bad.ts' }, check], root);
    assert.deepEqual(
      nodes.map((node) => [node.id, node.packageUses?.length, node.packageUsesUnread]),
      [
        ['bad', undefined, 'syntax-error'],
        [check.id, 1, undefined],
      ],
    );
  });

  it('another language, and a third-party Node, carry neither: driller does not read them', async () => {
    const root = project({ 'main.py': 'import requests\n', 'third_party/a.ts': source });
    const nodes: PackageUsesNode[] = [
      { id: 'py', name: 'main', file: 'main.py', startLine: 1, endLine: 1 },
      { ...check, file: 'third_party/a.ts', thirdParty: true },
    ];
    assert.deepEqual(await attachPackageUses(nodes, root), nodes);
  });
});

describe('W-186: finds the function the index means', () => {
  const at = async (source: string, name: string, opening: string, file = 'src/app.ts') => usesIn(source, name, opening, file);

  it('arrow functions, wrapped components, methods, constructors, object methods and assigned functions', async () => {
    const source = `import { z } from 'zod';
import { memo } from 'react';

export const parse = async (raw: string) => {
  return z.string().parse(raw);
};

export const Wrapped = memo(function Wrapped() {
  return z;
});

export class Reader {
  constructor() {
    z.string();
  }
  @memo
  async read(raw: string) {
    return z.string().parse(raw);
  }
}

export const table = {
  'by-name': () => {
    return z;
  },
};
`;
    assert.deepEqual(await at(source, 'parse', 'const parse'), ['z<z>@zod']);
    assert.deepEqual(await at(source, 'Wrapped', 'const Wrapped'), ['memo<memo>@react', 'z<z>@zod']);
    assert.deepEqual(await at(source, 'constructor', 'constructor()'), ['z<z>@zod']);
    // The backend starts a decorated method at its name, not its decorator.
    assert.deepEqual(await at(source, 'read', 'async read'), ['z<z>@zod']);
    // The backend keeps the quotes of a quoted key.
    assert.deepEqual(await at(source, "'by-name'", "'by-name'"), ['z<z>@zod']);
    const assigned = "const { join } = require('path');\n\nexports.find = function (dir) {\n  return join(dir, 'x');\n};\n";
    assert.deepEqual(await at(assigned, 'find', 'exports.find', 'lib/find.js'), ['join<join>@path']);
  });
});
