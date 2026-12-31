/**
 * W-188: drops the links codebase-memory-mcp matched by name alone when the
 * source file cannot reach the target's file.
 *
 * codebase-memory-mcp 0.10.8 records a `USAGE` edge from any identifier to a
 * function of the same name in another file, with nothing to say how it
 * matched: `error.code` "uses" a function called `code`, an interface member
 * `computeDiffScope` "calls" the function. Its `CALLS` edges say how they
 * resolved (`strategy`), and some of those are name-only too (`unique_name`,
 * `suffix_match`). On driller/app every cross-file `CALLS` edge resolved
 * through an import had the import behind it, and most name-matched ones did
 * not. Blast radius, entry candidates and load-time callers all count these
 * edges, so a false one changes what the map says about risk.
 *
 * A name-matched edge between two JavaScript or TypeScript files is dropped
 * when the source file imports neither the target's file nor a file that
 * re-exports it (relative paths, tsconfig aliases, the repository's own
 * packages; `import`, `export … from`, `import type`, `require`, `import()`).
 * Everything driller can't judge is kept: same-file edges, other languages, a
 * target file that is a global script, a file it can't read or parse, and a
 * file with an import it can't follow.
 *
 * Read-only (AD-17). The backend's edge is a guess, and this makes it a
 * narrower one, not a proof: a function passed in as a value and called by
 * another name is still out of sight.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';

import type { CodeMapEdge } from '@driller/graph-contracts';
import type ts from 'typescript';

import { createImportOrigin, createSpecifierResolver } from './import-origin';
import type { FetchedCodeMapEdge } from './mcp-client';

type TypeScript = typeof ts;

/** A Code Map edge as fetched: `byName` when the backend matched it by name alone. */
export type NameMatchEdge = FetchedCodeMapEdge;

/** The Node fields this reads: its id and its project-relative file. */
export interface NameMatchNode {
  id: string;
  file: string;
}

export interface NameMatchResult {
  /** The kept edges, as plain Code Map edges. */
  edges: CodeMapEdge[];
  /** How many name-matched edges were dropped. */
  dropped: number;
}

const JS_OR_TS = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
/** A CommonJS file says it is a module only by what it assigns. */
const COMMONJS_EXPORT = /\b(?:module\.exports|exports\.[\w$]+)\s*=/;
/** How long the filter may hold the Graph Service's thread before letting its other work run. */
const MAX_TURN_MS = 25;

/** What one file says about the files it can reach. */
interface ParsedSource {
  /** Every module it names: imports, re-exports, `require()`, `import()`, `/// <reference path>`. */
  specifiers: string[];
  /** The ones it passes on: `export … from`, or an import it exports again by name. */
  reexports: string[];
  /** It has an import or an export, so its names are not global. */
  isModule: boolean;
}

/** Where a file's imports lead: project files, folders of the repository's own packages, and whether that is all of them. */
interface Reach {
  files: Set<string>;
  folders: string[];
  complete: boolean;
}

const strip = ({ source, target, kind }: NameMatchEdge): CodeMapEdge => ({ source, target, kind });

function parseSource(ts: TypeScript, file: string, text: string): ParsedSource {
  const sourceFile = ts.createSourceFile(`/${file}`, text, ts.ScriptTarget.Latest, true);
  const specifiers: string[] = sourceFile.referencedFiles.map(({ fileName }) => (/^\.{1,2}\//.test(fileName) ? fileName : `./${fileName}`));
  const reexports: string[] = [];
  const importedNames = new Map<string, string>();
  const exportedNames = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      specifiers.push(specifier);
      const clause = node.importClause;
      if (clause?.name !== undefined) importedNames.set(clause.name.text, specifier);
      const named = clause?.namedBindings;
      if (named !== undefined && ts.isNamespaceImport(named)) importedNames.set(named.name.text, specifier);
      else if (named !== undefined) for (const element of named.elements) importedNames.set(element.name.text, specifier);
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined && ts.isStringLiteralLike(node.moduleSpecifier)) {
        specifiers.push(node.moduleSpecifier.text);
        reexports.push(node.moduleSpecifier.text);
      } else if (node.exportClause !== undefined && ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) exportedNames.add((element.propertyName ?? element.name).text);
      }
      return;
    }
    if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) {
      exportedNames.add(node.expression.text);
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const { expression } = node.moduleReference;
      if (ts.isStringLiteralLike(expression)) {
        specifiers.push(expression.text);
        importedNames.set(node.name.text, expression.text);
      }
      return;
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
      specifiers.push(node.argument.literal.text);
    }
    if (ts.isCallExpression(node)) {
      const [argument] = node.arguments;
      const loads =
        node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require');
      if (loads && argument !== undefined && ts.isStringLiteralLike(argument)) {
        specifiers.push(argument.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  for (const name of exportedNames) {
    const specifier = importedNames.get(name);
    if (specifier !== undefined) reexports.push(specifier);
  }
  return { specifiers, reexports, isModule: ts.isExternalModule(sourceFile) || COMMONJS_EXPORT.test(text) };
}

/** Builds the reach of each file in the project at `projectRoot`, reading files as it needs them. */
function createReach(ts: TypeScript, projectRoot: string, files: Iterable<string>) {
  const resolver = createSpecifierResolver(ts, projectRoot);
  const origin = createImportOrigin(ts, projectRoot, files);

  /** The folder of each package of this repository, by its `package.json` name. */
  const ownPackageFolders = new Map<string, string>();
  for (const folder of new Set([...files].flatMap((file) => foldersUp(path.posix.dirname(file))))) {
    try {
      const manifest: unknown = JSON.parse(readFileSync(path.join(projectRoot, folder, 'package.json'), 'utf8'));
      const name = typeof manifest === 'object' && manifest !== null ? (manifest as { name?: unknown }).name : undefined;
      if (typeof name === 'string' && !ownPackageFolders.has(name)) ownPackageFolders.set(name, folder);
    } catch {
      // No manifest here.
    }
  }

  const parsed = new Map<string, ParsedSource | undefined>();
  const parsedOf = (file: string): ParsedSource | undefined => {
    if (!parsed.has(file)) {
      let result: ParsedSource | undefined;
      try {
        result = parseSource(ts, file, readFileSync(path.join(projectRoot, file), 'utf8'));
      } catch {
        result = undefined;
      }
      parsed.set(file, result);
    }
    return parsed.get(file);
  };

  type Resolved = { file: string } | { folder: string } | 'outside' | 'unknown';
  const resolved = new Map<string, Resolved>();
  /** Where `specifier`, imported by `file`, leads: a project file, a package folder, `outside` the project's code, or `unknown`. */
  const resolveFrom = (specifier: string, file: string): Resolved => {
    const folder = path.posix.dirname(file);
    const key = `${folder}\0${specifier}`;
    let known = resolved.get(key);
    if (known === undefined) {
      known = resolveIn(specifier, folder, file);
      resolved.set(key, known);
    }
    return known;
  };
  const resolveIn = (specifier: string, folder: string, file: string): Resolved => {
    for (const options of resolver.aliasOptions(folder)) {
      const resolved = resolver.resolve(specifier, folder, options);
      const own = resolved === undefined ? undefined : resolver.inProject(resolved);
      if (own !== undefined && !own.split('/').includes('node_modules')) {
        return { file: own };
      }
    }
    const packageName = /^((?:@[\w.-]+\/)?[\w.-]+)/.exec(specifier)?.[1];
    const packageFolder = packageName === undefined ? undefined : ownPackageFolders.get(packageName);
    if (packageFolder !== undefined) {
      return { folder: packageFolder };
    }
    return origin(specifier, file) !== undefined ? 'outside' : 'unknown';
  };

  const reaches = new Map<string, Reach>();
  return (file: string): Reach => {
    const known = reaches.get(file);
    if (known !== undefined) return known;
    const reach: Reach = { files: new Set(), folders: [], complete: true };
    const source = parsedOf(file);
    if (source === undefined) {
      reach.complete = false;
    } else {
      // Each file reached, then what it re-exports, then what those re-export.
      const queue: { specifier: string; from: string }[] = source.specifiers.map((specifier) => ({ specifier, from: file }));
      while (queue.length > 0) {
        const { specifier, from } = queue.shift()!;
        const target = resolveFrom(specifier, from);
        if (target === 'unknown') {
          reach.complete = false;
        } else if (target !== 'outside' && 'folder' in target) {
          reach.folders.push(target.folder);
        } else if (target !== 'outside' && !reach.files.has(target.file)) {
          reach.files.add(target.file);
          if (JS_OR_TS.test(target.file)) {
            for (const reexport of parsedOf(target.file)?.reexports ?? []) queue.push({ specifier: reexport, from: target.file });
          }
        }
      }
    }
    reaches.set(file, reach);
    return reach;
  };
}

function foldersUp(folder: string): string[] {
  return folder === '' || folder === '.' ? [''] : [folder, ...foldersUp(path.posix.dirname(folder))];
}

const inFolder = (file: string, folder: string) => folder === '' || file.startsWith(`${folder}/`);

/**
 * Returns `edges` without the name-matched ones (`byName`) whose source
 * file can't reach the target's file, and how many it dropped. `nodes`'
 * files must be project-relative. Never throws: if the reader can't run,
 * every edge is kept.
 */
export async function dropUnimportedNameMatches(
  nodes: readonly NameMatchNode[],
  edges: readonly NameMatchEdge[],
  projectRoot: string,
): Promise<NameMatchResult> {
  const fileOf = new Map(nodes.map((node) => [node.id, node.file]));
  const judged = edges.filter((edge) => {
    const from = fileOf.get(edge.source);
    const to = fileOf.get(edge.target);
    return edge.byName === true && from !== undefined && to !== undefined && from !== to && JS_OR_TS.test(from) && JS_OR_TS.test(to);
  });
  if (judged.length === 0) {
    return { edges: edges.map(strip), dropped: 0 };
  }
  const drop = new Set<NameMatchEdge>();
  try {
    // Loaded on first use, like `package-uses.ts`.
    const { default: ts } = await import('typescript');
    const reachOf = createReach(ts, projectRoot, new Set(nodes.map((node) => node.file)));
    const targetIsModule = new Map<string, boolean>();
    let turnStarted = performance.now();
    for (const edge of judged) {
      const from = fileOf.get(edge.source)!;
      const to = fileOf.get(edge.target)!;
      const reach = reachOf(from);
      if (!targetIsModule.has(to)) {
        let isModule = false;
        try {
          const text = readFileSync(path.join(projectRoot, to), 'utf8');
          isModule = ts.isExternalModule(ts.createSourceFile(`/${to}`, text, ts.ScriptTarget.Latest)) || COMMONJS_EXPORT.test(text);
        } catch {
          isModule = false;
        }
        targetIsModule.set(to, isModule);
      }
      if (reach.complete && targetIsModule.get(to) === true && !reach.files.has(to) && !reach.folders.some((folder) => inFolder(to, folder))) {
        drop.add(edge);
      }
      if (performance.now() - turnStarted > MAX_TURN_MS) {
        await nextTurn();
        turnStarted = performance.now();
      }
    }
  } catch (error) {
    console.warn(`[graph-service] name-matched edges: not checked: ${error instanceof Error ? error.message : String(error)}`);
    return { edges: edges.map(strip), dropped: 0 };
  }
  return { edges: edges.filter((edge) => !drop.has(edge)).map(strip), dropped: drop.size };
}
