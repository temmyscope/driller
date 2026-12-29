/**
 * W-182: the small rule kit behind `architecture.test.ts` — ArchUnit-style
 * checks of the decisions in `docs/arc42.md` §9, read off the source with the
 * TypeScript compiler API the way `contractHome.test.ts` (AD-13) and the three
 * `key-boundary.test.ts` files (AD-4) already do. No dependency beyond
 * `typescript`, which the repo already has.
 *
 * Every check is a pure function of parsed sources, so the test can feed it
 * the repo's real files and, in its self-checks, a planted violation. Each
 * reports `Violation`s naming the repo-relative file and line; `report` turns
 * them into one failure message that names the decision and says what to do
 * instead.
 *
 * The checks are syntactic. They see an import, a call or a `new` by its
 * name, including an aliased import of the guarded name; they do not follow a
 * value through variables, re-exports or `export *`. Comments never count:
 * only syntax nodes are read.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Build output, dependencies, and Claude Code side sessions' worktrees (other checkouts of this repo). */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'out', '.vite', '.git', '.claude', 'e2e-artifacts']);

export interface Violation {
  /** Repo-relative, `/`-separated. */
  file: string;
  line: number;
  detail: string;
}

/** Repo-relative, `/`-separated. */
export function rel(file: string): string {
  return path.relative(repoRoot, file).split(path.sep).join('/');
}

export function abs(repoRelative: string): string {
  return path.join(repoRoot, ...repoRelative.split('/'));
}

/** A shipped (non-test) TypeScript source: not `*.test.ts(x)`, not a declaration file. */
export function isNonTestSource(name: string): boolean {
  return /\.(ts|tsx|mts)$/.test(name) && !/\.test\.(ts|tsx|mts)$/.test(name) && !name.endsWith('.d.ts');
}

/** Every non-test source under the repo-relative `dirs`, recursively, as absolute paths. */
export function sourceFiles(...dirs: string[]): string[] {
  const files: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && isNonTestSource(entry.name)) {
        files.push(full);
      }
    }
  };
  for (const dir of dirs) walk(abs(dir));
  return files.sort();
}

/** Every file named `name` under the repo, skipping `SKIPPED_DIRS`, as absolute paths. */
export function filesNamed(name: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && entry.name === name) {
        found.push(full);
      }
    }
  };
  walk(repoRoot);
  return found.sort();
}

/** The files a tsconfig compiles (its `include` minus its `exclude`), as absolute paths. */
export function tsconfigFiles(repoRelativeConfig: string): string[] {
  const configPath = abs(repoRelativeConfig);
  const read = ts.readConfigFile(configPath, (file) => ts.sys.readFile(file));
  if (read.error) throw new Error(`could not read ${repoRelativeConfig}`);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(configPath), undefined, configPath);
  return parsed.fileNames.map((file) => path.resolve(file)).sort();
}

/** Parses `file` (absolute); `text` stands in for its content (the self-checks plant violations this way). */
export function parseSource(file: string, text = readFileSync(file, 'utf8')): ts.SourceFile {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, kind);
}

export function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

export interface ModuleReference {
  specifier: string;
  line: number;
}

/** Every module `source` reaches: static and dynamic imports, `import type`, re-exports, `require()`, `import x = require()`, `import('x')` types. */
export function moduleReferences(source: ts.SourceFile): ModuleReference[] {
  const found: ModuleReference[] = [];
  const add = (literal: ts.StringLiteralLike): void => {
    found.push({ specifier: literal.text, line: lineOf(source, literal) });
  };
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      if (ts.isStringLiteral(node.moduleSpecifier)) add(node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      add(node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      add(node.arguments[0]);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      add(node.argument.literal);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** `node:fs`, `fs`, `fs/promises`: a Node built-in, with or without the `node:` prefix. */
export function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true;
  if (specifier.startsWith('.') || specifier.startsWith('@')) return false;
  const name = specifier.split('/')[0] ?? specifier;
  return builtinModules.includes(name);
}

/** The workspace packages by name (`@driller/desktop` → `apps/desktop`), read from their `package.json`. */
export function workspacePackages(): Map<string, string> {
  const packages = new Map<string, string>();
  for (const root of ['apps', 'packages', 'services']) {
    for (const entry of readdirSync(abs(root), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(abs(root), entry.name);
      try {
        const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: string };
        if (manifest.name) packages.set(manifest.name, dir);
      } catch {
        // Not a workspace package.
      }
    }
  }
  return packages;
}

/**
 * Where `specifier`, imported by `fromFile`, points inside this repo: a
 * relative or absolute path resolved against the importer, or a workspace
 * package name mapped to its directory (plus any subpath). `undefined` for an
 * npm dependency or a built-in.
 */
export function resolveInRepo(specifier: string, fromFile: string, packages: Map<string, string>): string | undefined {
  if (specifier.startsWith('.')) return path.resolve(path.dirname(fromFile), specifier);
  if (path.isAbsolute(specifier)) return path.resolve(specifier);
  if (specifier.startsWith('file:')) return fileURLToPath(specifier);
  for (const [name, dir] of packages) {
    if (specifier === name || specifier.startsWith(`${name}/`)) return path.join(dir, specifier.slice(name.length));
  }
  return undefined;
}

export function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** `a/b.ts` and `a/b` name the same module. */
function sameModule(a: string, b: string): boolean {
  const strip = (file: string): string => file.replace(/\.(ts|tsx|mts|js|mjs)$/, '');
  return strip(a) === strip(b);
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** "Files X must not import Y": each import in `sources` that `forbidden` names a reason for. */
export function forbiddenImports(
  sources: readonly ts.SourceFile[],
  forbidden: (specifier: string, fromFile: string) => string | undefined,
): Violation[] {
  return sources.flatMap((source) =>
    moduleReferences(source).flatMap(({ specifier, line }) => {
      const reason = forbidden(specifier, source.fileName);
      return reason ? [{ file: rel(source.fileName), line, detail: `imports '${specifier}' (${reason})` }] : [];
    }),
  );
}

/** "Only these files may import Z": each import `guarded` matches, in a file not in `allowlist` (repo-relative). */
export function importsOutsideAllowlist(
  sources: readonly ts.SourceFile[],
  guarded: (specifier: string) => boolean,
  allowlist: ReadonlyMap<string, string>,
): Violation[] {
  return forbiddenImports(
    sources.filter((source) => !allowlist.has(rel(source.fileName))),
    (specifier) => (guarded(specifier) ? 'not on the allowlist' : undefined),
  );
}

/**
 * Calls of the named APIs: a bare call (`writeFile(…)`), a method call on
 * anything (`fs.writeFile(…)`, `fs.promises.rm(…)`, `deps.fs.mkdir(…)`), and
 * a call through an alias imported from one of `aliasModules`
 * (`import { writeFile as save } from 'node:fs/promises'`).
 */
export function callsOf(source: ts.SourceFile, names: ReadonlySet<string>, aliasModules: ReadonlySet<string>): Violation[] {
  const aliases = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (!aliasModules.has(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const imported = (element.propertyName ?? element.name).text;
        if (names.has(imported)) aliases.set(element.name.text, imported);
      }
    }
  }
  const found: Violation[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      let called: string | undefined;
      if (ts.isIdentifier(callee)) {
        called = names.has(callee.text) ? callee.text : aliases.get(callee.text);
      } else if (ts.isPropertyAccessExpression(callee) && names.has(callee.name.text)) {
        called = callee.name.text;
      } else if (
        ts.isElementAccessExpression(callee) &&
        ts.isStringLiteralLike(callee.argumentExpression) &&
        names.has(callee.argumentExpression.text)
      ) {
        called = callee.argumentExpression.text;
      }
      if (called) found.push({ file: rel(source.fileName), line: lineOf(source, node), detail: `calls ${called}()` });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** "Only these files may call Z": each call `callsOf` finds, in a file not in `allowlist` (repo-relative). */
export function callsOutsideAllowlist(
  sources: readonly ts.SourceFile[],
  names: ReadonlySet<string>,
  aliasModules: ReadonlySet<string>,
  allowlist: ReadonlyMap<string, string>,
): Violation[] {
  return sources.filter((source) => !allowlist.has(rel(source.fileName))).flatMap((source) => callsOf(source, names, aliasModules));
}

/** Local names `source` binds to `exported` from `module` (`import { BrowserWindow as Win } from 'electron'` → `Win`). */
function importedAs(source: ts.SourceFile, module: string, exported: string): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== module) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if ((element.propertyName ?? element.name).text === exported) names.add(element.name.text);
      }
    }
  }
  return names;
}

/** Where each local import binding in `source` comes from: name → `{ specifier, exported }`. */
function importBindings(source: ts.SourceFile): Map<string, { specifier: string; exported: string }> {
  const bindings = new Map<string, { specifier: string; exported: string }>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const named = statement.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) {
      for (const element of named.elements) {
        bindings.set(element.name.text, {
          specifier: statement.moduleSpecifier.text,
          exported: (element.propertyName ?? element.name).text,
        });
      }
    }
  }
  return bindings;
}

export interface OptionsBuilder {
  /** The exported function's name. */
  name: string;
  /** Its module, repo-relative (`apps/desktop/main/window-options.ts`). */
  module: string;
}

export interface Construction extends Violation {
  /** Whether the options come from a direct call of a known builder. */
  viaBuilder: boolean;
}

/**
 * Each `new <Class>(…)` in `sources`, for `classes` from `electron` (by name,
 * by alias, or as `electron.<Class>`), and whether its first argument is a
 * direct call of one of `builders` imported from that builder's own module.
 */
export function constructions(
  sources: readonly ts.SourceFile[],
  classes: readonly string[],
  builders: readonly OptionsBuilder[],
): Construction[] {
  const found: Construction[] = [];
  for (const source of sources) {
    const localClass = new Map<string, string>();
    for (const name of classes) {
      for (const local of importedAs(source, 'electron', name)) localClass.set(local, name);
    }
    const bindings = importBindings(source);
    const isBuilderCall = (arg: ts.Expression | undefined): boolean => {
      if (!arg || !ts.isCallExpression(arg) || !ts.isIdentifier(arg.expression)) return false;
      const binding = bindings.get(arg.expression.text);
      if (!binding || !binding.specifier.startsWith('.')) return false;
      const target = path.resolve(path.dirname(source.fileName), binding.specifier);
      return builders.some((builder) => builder.name === binding.exported && sameModule(target, abs(builder.module)));
    };
    const visit = (node: ts.Node): void => {
      if (ts.isNewExpression(node)) {
        const callee = node.expression;
        const constructed = ts.isIdentifier(callee)
          ? localClass.get(callee.text)
          : ts.isPropertyAccessExpression(callee) && classes.includes(callee.name.text)
            ? callee.name.text
            : undefined;
        if (constructed) {
          const viaBuilder = isBuilderCall(node.arguments?.[0]);
          found.push({
            file: rel(source.fileName),
            line: lineOf(source, node),
            detail: viaBuilder
              ? `new ${constructed}(…) via a builder`
              : `new ${constructed}(…) takes options that are not a direct call of ${builders.map((b) => b.name).join(' or ')}`,
            viaBuilder,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** The constructions `constructions` finds whose options do not come from a builder. */
export function constructionsOutsideBuilders(
  sources: readonly ts.SourceFile[],
  classes: readonly string[],
  builders: readonly OptionsBuilder[],
): Violation[] {
  return constructions(sources, classes, builders)
    .filter((construction) => !construction.viaBuilder)
    .map(({ file, line, detail }) => ({ file, line, detail }));
}

/** Whether `source` declares an exported function named `name`. */
export function exportsFunction(source: ts.SourceFile, name: string): boolean {
  return source.statements.some(
    (statement) =>
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === name &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true,
  );
}

/** Each import in `sources` of the repo module `target` (repo-relative), from a file `mayImport` refuses. */
export function importersOf(
  sources: readonly ts.SourceFile[],
  target: string,
  mayImport: (repoRelativeImporter: string) => boolean,
): Violation[] {
  return sources
    .filter((source) => !mayImport(rel(source.fileName)))
    .flatMap((source) =>
      moduleReferences(source)
        .filter(({ specifier }) => specifier.startsWith('.') && sameModule(path.resolve(path.dirname(source.fileName), specifier), abs(target)))
        .map(({ line }) => ({ file: rel(source.fileName), line, detail: `imports ${target}` })),
    );
}

/** `electron` and its process-specific entry points (`electron/main`, `electron/renderer`, `electron/common`, `electron/utility`). */
function isElectronModule(specifier: string): boolean {
  return specifier === 'electron' || specifier.startsWith('electron/');
}

/**
 * Each use of an Electron API named in `apis`: a named import of it from
 * `electron` (aliased or not), and any `.name` property access
 * (`electron.crashReporter`, `require('electron').crashReporter`, and a
 * destructuring default such as `const { crashReporter } = electron` too).
 */
export function electronApiUses(sources: readonly ts.SourceFile[], apis: ReadonlySet<string>): Violation[] {
  const found: Violation[] = [];
  for (const source of sources) {
    const add = (node: ts.Node, api: string, how: string): void => {
      found.push({ file: rel(source.fileName), line: lineOf(source, node), detail: `${how} electron's ${api}` });
    };
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && isElectronModule(node.moduleSpecifier.text)) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            const imported = (element.propertyName ?? element.name).text;
            if (apis.has(imported)) add(element, imported, 'imports');
          }
        }
      } else if (ts.isPropertyAccessExpression(node) && apis.has(node.name.text)) {
        add(node, node.name.text, 'uses');
      } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const key = node.propertyName ?? node.name;
        if (ts.isIdentifier(key) && apis.has(key.text)) add(node, key.text, 'destructures');
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

export const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
  'bundleDependencies',
  'bundledDependencies',
  'overrides',
] as const;

/** Each dependency a `package.json` (its text, at repo-relative `file`) lists that `forbidden` names a reason for. */
export function forbiddenDependencies(
  file: string,
  text: string,
  forbidden: (dependency: string) => string | undefined,
): Violation[] {
  const manifest = JSON.parse(text) as Record<string, unknown>;
  const lines = text.split('\n');
  const lineOfKey = (key: string): number => {
    const index = lines.findIndex((line) => line.includes(`"${key}"`));
    return index === -1 ? 1 : index + 1;
  };
  return DEPENDENCY_FIELDS.flatMap((field) => {
    const value = manifest[field];
    const names = Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string')
      : value && typeof value === 'object'
        ? Object.keys(value)
        : [];
    return names.flatMap((name) => {
      const reason = forbidden(name);
      return reason ? [{ file, line: lineOfKey(name), detail: `${field} lists '${name}' (${reason})` }] : [];
    });
  });
}

/**
 * One failure message: the decision, each offending `file:line`, and what to
 * do instead. Empty when there is nothing to report, so a test can
 * `assert.equal(report(…), '')` and fail with the whole message.
 */
export function report(decision: string, violations: readonly Violation[], instead: string): string {
  if (violations.length === 0) return '';
  const sites = violations.map((violation) => `  ${violation.file}:${violation.line}: ${violation.detail}`).join('\n');
  return `${decision}\n${sites}\nInstead: ${instead}`;
}
