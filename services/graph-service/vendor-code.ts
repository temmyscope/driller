/**
 * W-185 (enterprise backlog item 6, moved to open-source driller; founder
 * decision 2026-12-29): vendored code is kept off the Code Map.
 *
 * codebase-memory-mcp 0.10.8 already skips `vendor/`, `vendored/`,
 * `node_modules/`, `bower_components/` and `Pods/` at index time, but indexes
 * `third_party/`, `3rdparty/`, `extern/`, `external/`, `deps/` and checked-in
 * minified bundles as ordinary source (seen on a probe repo, 2026-12-29). So
 * a project's map, Path Trace and metrics counted that code as the project's
 * own. driller can't tell the backend to skip it: the only lever is a
 * `.cbmignore` in the project, and driller never writes there (AD-17).
 *
 * The founder's rule: project code calling third-party code may show on the
 * map, but nothing below that level. So `boundVendorCode` keeps each vendor
 * function that project code calls directly, marked `thirdParty`, with only
 * the calls into it. Its own calls, the rest of the vendor code and every
 * edge out of vendor code are dropped. With no outgoing edge a boundary Node
 * has nothing to drill into and Path Trace stops at it. Each caller lists its
 * third-party callees as `thirdPartyCalls`.
 *
 * Calls into packages, and into the folders the backend skips, leave no edge
 * and no Node in the index, so they can never be cards. Node detail lists
 * them from the file's own imports instead (W-186, `package-uses.ts`).
 */
import { nodeDisplayName, type CodeMapNodeKind, type NodeMemberOf, type ThirdPartyCall } from '@driller/graph-contracts';

import { projectSegments } from './test-code';

/** Directory segments (lower-cased) the backend skips at index time, so nothing in them is ever a Node. */
const UNINDEXED_VENDOR_SEGMENTS: ReadonlySet<string> = new Set(['vendor', 'vendored', 'node_modules', 'bower_components', 'pods']);

/** Directory segments (lower-cased) whose contents are vendored code. */
const VENDOR_DIRECTORY_SEGMENTS: ReadonlySet<string> = new Set([
  // The backend's own skip list, matched again in case another version indexes them.
  ...UNINDEXED_VENDOR_SEGMENTS,
  // Indexed by the backend as ordinary source.
  'third_party',
  'third-party',
  'thirdparty',
  '3rdparty',
  'extern',
  'external',
  'deps',
]);

/** A checked-in minified bundle: `*.min.js`, `*.min.mjs`, `*.min.cjs`. */
const MINIFIED_BUNDLE = /\.min\.[cm]?js$/i;

/**
 * Whether a project-relative file path is vendored code. Pure. A file named
 * like a minified bundle always is; a directory segment counts only inside
 * the project (`projectSegments`), so a project stored under `~/external/`
 * is not vendor code.
 */
export function isVendorPath(file: string): boolean {
  const { segments, inside } = projectSegments(file);
  const basename = segments[segments.length - 1];
  if (basename === undefined) {
    return false;
  }
  if (MINIFIED_BUNDLE.test(basename)) {
    return true;
  }
  if (!inside) {
    return false;
  }
  return segments.slice(0, -1).some((segment) => VENDOR_DIRECTORY_SEGMENTS.has(segment.toLowerCase()));
}

/**
 * W-186: whether a project-relative path is in a vendor folder the backend
 * never indexes, so a call into it leaves no trace in the index. Pure.
 */
export function isUnindexedVendorPath(file: string): boolean {
  return file.split('/').some((segment) => UNINDEXED_VENDOR_SEGMENTS.has(segment.toLowerCase()));
}

/** Node kinds that can be a boundary Node: what a call can land on. Types and Modules never are. */
const NOT_A_CALLEE: ReadonlySet<CodeMapNodeKind> = new Set(['Module', 'Type', 'Interface']);

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Keeps project code and the vendor functions it calls directly; drops the
 * rest of the vendor code. `nodes`' `file` must already be project-relative.
 *  - A vendor Node is kept, with `thirdParty: true`, exactly when a project
 *    Node has a `CALLS` edge to it and it is not a Module, Type or Interface.
 *  - An edge is kept when its source is project code and its target is
 *    project code or a kept boundary Node through `CALLS`. So no edge leaves
 *    vendor code, and a project's `USAGE` of vendor code is dropped.
 *  - A project Node that calls boundary Nodes carries them as
 *    `thirdPartyCalls`, one entry per callee, sorted by name, file, then id;
 *    the name is the one text shows (W-184: `Type.method` for a method).
 * Nodes are classified one by one, like `excludeTestCode`, so a vendor Node
 * sharing an id with a project Node never takes the project one with it; an
 * id a project Node carries is project code. Returns the inputs themselves
 * when there is no vendor code.
 */
export function boundVendorCode<
  TNode extends { id: string; name: string; file: string; kind: CodeMapNodeKind; memberOf?: NodeMemberOf },
  TEdge extends { source: string; target: string; kind: string },
>(
  nodes: TNode[],
  edges: TEdge[],
): { nodes: (TNode & { thirdParty?: true; thirdPartyCalls?: ThirdPartyCall[] })[]; edges: TEdge[] } {
  const vendor = nodes.filter((node) => isVendorPath(node.file));
  if (vendor.length === 0) {
    return { nodes, edges };
  }
  const projectIds = new Set(nodes.filter((node) => !isVendorPath(node.file)).map((node) => node.id));
  const callableVendor = new Map(
    vendor.filter((node) => !projectIds.has(node.id) && !NOT_A_CALLEE.has(node.kind)).map((node) => [node.id, node]),
  );
  const boundaryIds = new Set<string>();
  const callsByCaller = new Map<string, Map<string, ThirdPartyCall>>();
  const keptEdges = edges.filter((edge) => {
    if (!projectIds.has(edge.source)) {
      return false;
    }
    if (projectIds.has(edge.target)) {
      return true;
    }
    const callee = callableVendor.get(edge.target);
    if (edge.kind !== 'CALLS' || callee === undefined) {
      return false;
    }
    boundaryIds.add(callee.id);
    const byId = callsByCaller.get(edge.source) ?? new Map<string, ThirdPartyCall>();
    byId.set(callee.id, { id: callee.id, name: nodeDisplayName(callee), file: callee.file });
    callsByCaller.set(edge.source, byId);
    return true;
  });
  const keptNodes = nodes.flatMap((node): (TNode & { thirdParty?: true; thirdPartyCalls?: ThirdPartyCall[] })[] => {
    if (!isVendorPath(node.file)) {
      const calls = callsByCaller.get(node.id);
      if (calls === undefined) {
        return [node];
      }
      const thirdPartyCalls = [...calls.values()].sort(
        (a, b) => compare(a.name, b.name) || compare(a.file, b.file) || compare(a.id, b.id),
      );
      return [{ ...node, thirdPartyCalls }];
    }
    return boundaryIds.has(node.id) && callableVendor.get(node.id) === node ? [{ ...node, thirdParty: true }] : [];
  });
  return { nodes: keptNodes, edges: keptEdges };
}
