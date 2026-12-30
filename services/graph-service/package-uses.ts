/**
 * W-186: what each Node uses from packages, read from its own file.
 *
 * codebase-memory-mcp 0.10.8 records no `CALLS` edge, no `IMPORTS` edge and
 * no Node for a call into a package (`zod`, `node:fs`) or into a folder it
 * skips (`vendor/`, `node_modules/`), so a Node that calls one looks as if it
 * calls nothing there. This reads the file instead (read-only, AD-17), with
 * TypeScript's parser: which names it imports from outside the project's
 * code (`import-origin.ts`), and which of them the Node's own lines use
 * (`import-bindings.ts`).
 *
 * It is a heuristic and is labelled as one: `packageUses` is never an edge or
 * a card, and no trace, metric or risk signal reads it. It does not see a
 * package reached through another variable (`const schema = z.object()` at the
 * top of the file, used below). JavaScript and TypeScript only.
 *
 * A file that can't be read says why (`packageUsesUnread`), so it never looks
 * like one that uses no packages.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';

import type { CodeMapNode, PackageUse, PackageUsesUnread } from '@driller/graph-contracts';
import type ts from 'typescript';

import { functionPlaces, locateFunction, parseFile, readFileImports, usedImports } from './import-bindings';
import { createImportOrigin, type ImportOrigin } from './import-origin';

type TypeScript = typeof ts;

/** The Node fields this reads and sets. */
export type PackageUsesNode = Pick<
  CodeMapNode,
  'id' | 'name' | 'file' | 'startLine' | 'endLine' | 'thirdParty' | 'packageUses' | 'packageUsesUnread'
>;

const JS_OR_TS = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

/** How long the reader may hold the Graph Service's thread before letting its other work run. */
const MAX_TURN_MS = 25;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** What one Node's file says: the names it uses (maybe none), or why that is unknown. */
type Reading = PackageUse[] | PackageUsesUnread;

/** The source of a project-relative `file`, or `undefined` when it can't be read or is outside the project. */
async function readSource(projectRoot: string, file: string): Promise<string | undefined> {
  const absolute = path.resolve(projectRoot, file);
  const relative = path.relative(projectRoot, absolute);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return undefined;
  }
  return readFile(absolute, 'utf8').catch(() => undefined);
}

/** Reads what each of `nodes`, all in `file`, uses from outside the project's code. */
function readUses(ts: TypeScript, origin: ImportOrigin, file: string, source: string, nodes: readonly PackageUsesNode[]): Reading[] {
  const parsed = parseFile(ts, `/${file}`, source);
  if (!parsed.valid) {
    return nodes.map(() => 'syntax-error');
  }
  const all = readFileImports(ts, parsed.file);
  const isOutside = ({ specifier }: { specifier: string }) => origin(specifier, file) !== undefined;
  const imports = { bindings: all.bindings.filter(isOutside), inline: all.inline.filter(isOutside) };
  if (imports.bindings.length + imports.inline.length === 0) {
    return nodes.map(() => []);
  }
  const places = functionPlaces(ts, parsed.file);
  return nodes.map((node) => {
    const own = locateFunction(places, node.name, node.startLine, node.endLine);
    if (own === undefined) {
      return 'not-located';
    }
    const uses = new Map<string, PackageUse>();
    for (const { name, imported, specifier } of usedImports(ts, parsed, imports, own, node.startLine)) {
      const from = origin(specifier, file)!;
      uses.set(JSON.stringify([from, name, imported]), { name, imported, from });
    }
    return [...uses.values()].sort((a, b) => compare(a.from, b.from) || compare(a.name, b.name) || compare(a.imported, b.imported));
  });
}

/**
 * Sets `packageUses`, or `packageUsesUnread`, on each JavaScript or
 * TypeScript Node. `nodes`' `file` must already be project-relative. A
 * third-party Node (W-185) and a Node in another language are left as they
 * are. Never throws: a file that defeats the reader is `unreadable`.
 */
export async function attachPackageUses<TNode extends PackageUsesNode>(nodes: TNode[], projectRoot: string): Promise<TNode[]> {
  const byFile = new Map<string, TNode[]>();
  for (const node of nodes) {
    if (node.thirdParty !== true && JS_OR_TS.test(node.file)) {
      byFile.set(node.file, [...(byFile.get(node.file) ?? []), node]);
    }
  }
  if (byFile.size === 0) {
    return nodes;
  }
  // Until its file is read, a Node's uses are unknown, never none.
  const readings = new Map<TNode, Reading>([...byFile.values()].flat().map((node) => [node, 'unreadable']));
  try {
    // Loaded on first use: a project with no JavaScript or TypeScript never pays for it.
    const { default: ts } = await import('typescript');
    const origin = createImportOrigin(ts, projectRoot, byFile.keys());
    let turnStarted = performance.now();
    for (const [file, inFile] of byFile) {
      const source = await readSource(projectRoot, file);
      if (source !== undefined) {
        try {
          readUses(ts, origin, file, source, inFile).forEach((reading, i) => readings.set(inFile[i]!, reading));
        } catch (error) {
          console.warn(`[graph-service] package uses: couldn't read ${file}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (performance.now() - turnStarted > MAX_TURN_MS) {
        await nextTurn();
        turnStarted = performance.now();
      }
    }
  } catch (error) {
    console.warn(`[graph-service] package uses: not read: ${error instanceof Error ? error.message : String(error)}`);
  }
  return nodes.map((node) => {
    const reading = readings.get(node);
    if (typeof reading === 'string') {
      return { ...node, packageUsesUnread: reading };
    }
    return reading !== undefined && reading.length > 0 ? { ...node, packageUses: reading } : node;
  });
}
