/**
 * The Agent-Facing Query Surface (Epic 5, Story 5.1): a secured MCP server,
 * hosted inside this subprocess (AD-1's `utilityProcess.fork`), that lets
 * other agents/tools query driller's Code Map the same way the renderer
 * does. Phase 1 proved the transport/security baseline with one operation,
 * Node lookup. Phase 2 wires the remaining four operations onto that same
 * baseline — Path Trace (`trace_path`), Blast Radius expansion
 * (`expand_blast_radius`), diff-scoped Node-set computation
 * (`compute_diff_scope`), and coverage-check retrieval
 * (`get_coverage_summary`) — each a thin `registerTool` wrapper over its
 * already-exported, already-reviewed compute function from `index.ts`
 * (AD-13: defined once, never re-implemented for this surface). No changes
 * to Phase 1's transport/security middleware in this phase (Boundaries &
 * Constraints, spec-5-1-phase-2).
 *
 * Security model (Boundaries & Constraints, epic-5-context.md's Technical
 * Decisions):
 *  - Binds strictly to `127.0.0.1` — never `0.0.0.0`, never an externally
 *    reachable interface.
 *  - Every request is validated on two independent layers before it ever
 *    reaches `transport.handleRequest`: `Origin` (via `originValidationResponse`
 *    + `localhostAllowedOrigins()`) and, separately, `Host` (via
 *    `hostHeaderValidationResponse` + `localhostAllowedHostnames()`) —
 *    defense-in-depth against DNS-rebinding (CVE-2025-49596). Host validation
 *    is never skipped just because Origin already passed. Note: a request
 *    with NO `Origin` header at all passes that specific check by design
 *    (`validateOriginHeader`'s own doc comment — non-browser MCP clients
 *    typically don't send one); Origin validation defends specifically
 *    against a *browser*-originated cross-origin request reaching this
 *    server. For a same-machine, non-browser local process, it's Host
 *    validation plus the loopback bind — not Origin validation, and not any
 *    v1 auth (there is none) — that actually gates access.
 *  - Deliberately does NOT use `WebStandardStreamableHTTPServerTransportOptions`'s
 *    own `allowedOrigins`/`allowedHosts`/`enableDnsRebindingProtection`
 *    constructor options — each is marked `@deprecated` in the installed
 *    `@modelcontextprotocol/server@2.0.0` SDK's own type definitions ("Use
 *    external middleware instead"); the standalone validator functions above,
 *    called as middleware ahead of `handleRequest`, are the current approach.
 *  - No authentication in v1 (PRD §9, explicitly deferred) — Origin/Host
 *    validation is the whole v1 security model, applied regardless.
 *
 * The transport speaks Web Standard `Request`/`Response` (Node 18+'s global
 * `fetch` types), not Node's own `IncomingMessage`/`ServerResponse`. The
 * Node↔Web-Standard bridge itself is `@modelcontextprotocol/node`'s own
 * `toNodeHandler` (review round 1: a hand-rolled version of this same bridge
 * previously lived here — replaced because the official adapter already
 * handles response-stream backpressure (`res.on('drain', ...)`) and abort
 * cleanup (`res.on('close', ...)` tied to an `AbortController`) more
 * robustly than a bespoke version was ever going to, without duplicating
 * SDK-maintained logic in application code).
 */

import http from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import {
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  McpServer,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { z } from 'zod';

import { createMcpRequestHandler } from './mcp-http';
import type { CodeMapNode, McpServerStatusMessage } from '@driller/ipc-contracts';
import {
  BLAST_RADIUS_DEFAULT_HOPS,
  BLAST_RADIUS_SEED_MAX,
  PATH_TRACE_MAX_NODES,
  CHANGED_CONTRACT_MAX_DEPENDENT_IDS,
  CROSS_SECTION_CALLS_MAX,
  ENTRY_CANDIDATE_LOADED_BY_MAX,
  ENTRY_CANDIDATE_MAX,
  ENTRY_CANDIDATE_MIN_REACH,
  FOLDED_TYPE_LOOKUP_MAX_USED_BY,
  nodeDisplayName,
  CO_CHANGE_MAX_ENTRIES,
  CO_CHANGE_MIN_COMMITS,
  CO_CHANGE_MIN_SCORE,
  SIMILAR_TO_MAX_ENTRIES,
  SIMILAR_TO_MIN_JACCARD,
  TESTED_BY_MAX_TESTS,
  type CoverageSummaryResult,
  type EntryCandidatesResult,
  type FoldedModule,
  type FoldedType,
  type NodeLookupResult,
  type NodeMemberOf,
  type PathTraceResult,
  type UnknownSectionResult,
} from '@driller/graph-contracts';
// W-074: from `index.ts`, but through `agent-ops.ts` — never `import ... from './index'`,
// which made the two modules a cycle and started the service on import.
import { agentOps } from './agent-ops';
import { sectionOfFile } from './project-scope';

/**
 * A distinctive, uncommon port (confirmed with the human) outside typical
 * dev-server ranges (3000/8000/8080/5000), minimizing collision risk with
 * other local tooling.
 */
export const MCP_SERVER_PORT = 39217;

/**
 * Request-body ceiling (review round 1, High): every legitimate call this
 * surface ever receives is a small MCP JSON-RPC tool-call payload — this is
 * generous headroom over that, not a tuned-to-the-byte limit. Enforced by
 * `contentLengthExceedsLimit` below on the raw `Content-Length` header,
 * before `toNodeHandler`'s own request conversion ever reads a single byte
 * of the body into memory (see that function's own doc comment for why this
 * ordering — not a check inside the `fetch` handler — is the only point
 * that actually bounds memory use).
 */
const MAX_REQUEST_BODY_BYTES = 1024 * 1024; // 1 MiB

/**
 * Generous but finite, for a server that only ever sees local-loopback
 * traffic — closes off slow-loris-style connections holding sockets open
 * indefinitely (review round 1, Medium: Node's own defaults for
 * `headersTimeout`/`requestTimeout` are far looser, tuned for public-internet
 * servers, and `timeout`/`Server#timeout` defaults to unlimited).
 */
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const SOCKET_IDLE_TIMEOUT_MS = 30_000;

/**
 * P4-6: `NodeLookupResult` is declared once in `@driller/graph-contracts`
 * (AD-13) — imported above and re-exported here so this module's public
 * surface is unchanged.
 */
export type { NodeLookupResult };

/**
 * Looks `nodeId` up in `nodes` (the caller's live `activeCodeMapNodes`,
 * passed as a getter — see `startMcpServer`'s own doc comment for why).
 *
 * Mirrors `computeBlastRadiusExpansionResult`'s established guard verbatim
 * (same message) rather than inventing a new phrasing for the same
 * "no project has finished indexing yet" condition (I/O & Edge-Case Matrix).
 *
 * P0-4: `deriveLive` is applied to the found Node only — `index.ts` injects
 * `live-node.ts`'s `deriveLiveNode`, so the cached fetch-time snapshot's
 * summary/staleness and record-backed signals are re-derived from the live
 * record store at query time. The not-found/error paths are unchanged; a
 * throw from `deriveLive` becomes an explicit `{status: 'error'}`.
 *
 * P4-2 phase 3a: an id that is no map Node but is a Module folded into its
 * file (`foldedModules`, the live `activeFoldedModules`) resolves as
 * `{status: 'folded', folded: true, kind: 'Module', nodeId, file, uses, usesTypes}` —
 * never `'not-found'`. A map Node wins over a folded Module with the same id.
 *
 * P4-2 phase 3b: likewise an id that is a Type/Interface folded off the map
 * (`foldedTypes`, the live `activeFoldedTypes`) resolves as `{status:
 * 'folded', folded: true, kind, nodeId, name, file, startLine, endLine,
 * usedBy, usedByTotal, usedByKinds, implements, implementedBy, refersTo,
 * referencedByTypes}`, with `usedBy` capped at
 * `FOLDED_TYPE_LOOKUP_MAX_USED_BY`. A map Node, then a folded Module, wins
 * over a folded type with the same id.
 */
export function lookupNode(
  nodeId: string,
  nodes: CodeMapNode[] | undefined,
  deriveLive: (cached: CodeMapNode) => CodeMapNode,
  foldedModules: readonly FoldedModule[] = [],
  foldedTypes: readonly FoldedType[] = [],
): NodeLookupResult {
  if (!nodes) {
    return { status: 'error', message: 'No project has finished indexing yet.' };
  }
  const node = nodes.find((candidate) => candidate.id === nodeId);
  if (!node) {
    const folded = foldedModules.find((module) => module.moduleIds.includes(nodeId));
    if (folded) {
      return {
        status: 'folded',
        folded: true,
        kind: 'Module',
        nodeId,
        file: folded.file,
        uses: folded.uses,
        usesTypes: folded.usesTypes ?? [],
      };
    }
    const type = foldedTypes.find((candidate) => candidate.id === nodeId);
    if (type) {
      return {
        status: 'folded',
        folded: true,
        kind: type.kind,
        nodeId,
        name: type.name,
        file: type.file,
        startLine: type.startLine,
        endLine: type.endLine,
        usedBy: type.usedBy.slice(0, FOLDED_TYPE_LOOKUP_MAX_USED_BY),
        usedByTotal: type.usedByTotal,
        usedByKinds: type.usedByKinds,
        implements: type.implements,
        implementedBy: type.implementedBy,
        refersTo: type.refersTo,
        referencedByTypes: type.referencedByTypes,
      };
    }
    return { status: 'not-found' };
  }
  // A throw while re-deriving (e.g. a record-store read failing) must still
  // come back as this tool's own explicit error state, never a rejected
  // tool call (AD-13).
  try {
    return { status: 'ok', node: deriveLive(node) };
  } catch (error) {
    return {
      status: 'error',
      message: `Failed to read this Node's current state: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * P4-4 phase 2b: one section's build, as `lookup_node` reads it —
 * `index.ts`'s `getSectionCodeMap(section)`, the memoized
 * `buildScopedCodeMap(activeRawCodeMap.raw, sectionPredicate)` (the same
 * build the renderer gets for that section). `appliedScope` is the scope the
 * raw cache was built under, which decides which section owns a file.
 */
export interface SectionCodeMapLookup {
  readonly status: 'section';
  readonly nodes: CodeMapNode[];
  readonly foldedModules: FoldedModule[];
  readonly foldedTypes: FoldedType[];
  readonly appliedScope: readonly string[];
}

/** P4-4 phase 2b: what `getSectionCodeMap(section)` answers. */
export type SectionCodeMapResult = SectionCodeMapLookup | UnknownSectionResult | { status: 'error'; message: string };

/**
 * P4-4 phase 2b (AD-13 "Section scope"): Node lookup WITH a `section`. The
 * id is looked up in the section's own build (`lookupNode` over its Nodes,
 * folded Modules and folded types, so a Node's severities, blast-radius
 * counts and section-scoped links are the section's — never the whole-scope
 * cached Node's). An id the section build doesn't hold but the whole scope
 * does (a map Node, or a folded Module or type, by its `file`) is the
 * explicit `not-in-section`, naming the section that owns it under the
 * nearest-entry rule; never `not-found`. An unknown section, the
 * map-refreshing error and "no project indexed" come from `sectionMap`
 * as-is.
 */
export function lookupNodeInSection(
  nodeId: string,
  section: string,
  sectionMap: SectionCodeMapResult,
  deriveLive: (cached: CodeMapNode) => CodeMapNode,
  wholeScope: {
    nodes: readonly CodeMapNode[] | undefined;
    foldedModules: readonly FoldedModule[];
    foldedTypes: readonly FoldedType[];
  },
): NodeLookupResult {
  if (sectionMap.status !== 'section') {
    return sectionMap;
  }
  const inSection = lookupNode(nodeId, sectionMap.nodes, deriveLive, sectionMap.foldedModules, sectionMap.foldedTypes);
  if (inSection.status !== 'not-found') {
    return inSection;
  }
  const file =
    wholeScope.nodes?.find((node) => node.id === nodeId)?.file ??
    wholeScope.foldedModules.find((module) => module.moduleIds.includes(nodeId))?.file ??
    wholeScope.foldedTypes.find((type) => type.id === nodeId)?.file;
  const nodeSection = file === undefined ? undefined : sectionOfFile(file, sectionMap.appliedScope);
  // An id whose file no section owns is in no section of this scope at all:
  // `not-found`, as the whole-scope lookup would say. Review round 1: so is
  // one whose owner IS the requested section (the build lacks it, so it is
  // no Node there) — never a self-contradicting `not-in-section`. (Both are
  // unreachable while the whole-scope caches and the section build come
  // from the same fetch.)
  if (nodeSection === undefined || nodeSection === section) {
    return inSection;
  }
  return { status: 'not-in-section', nodeId, section, nodeSection };
}

/**
 * True when `req` must be rejected outright for carrying (or possibly
 * carrying) a body over `MAX_REQUEST_BODY_BYTES`.
 *
 * This has to run — and reject — before `toNodeHandler`'s generated Node
 * handler is ever invoked, not inside the `fetch` callback passed to it
 * (review round 1, High): `@modelcontextprotocol/node`'s `toNodeHandler`
 * calls its own internal `toWebRequest` to fully buffer the incoming body
 * into memory as a string *before* it ever calls `handler.fetch` — a check
 * placed inside that `fetch` callback would only run after the oversized
 * body had already been read in full, defeating the point. Checking the raw
 * `Content-Length` header here, ahead of handing the request to
 * `toNodeHandler` at all, is the only point that actually bounds memory use.
 *
 * A request with no valid `Content-Length` (most commonly chunked
 * transfer-encoding) is rejected too, deliberately: every legitimate client
 * of this surface — including this repo's own
 * `@modelcontextprotocol/client` `StreamableHTTPClientTransport` — sends a
 * fully-buffered JSON body with an explicit `Content-Length`, never
 * chunked, so this costs nothing functionally while closing the obvious
 * bypass (omit `Content-Length`, still send an unbounded chunked body).
 */
function contentLengthExceedsLimit(req: http.IncomingMessage): boolean {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    // No body is ever read for these regardless (`toWebRequest`'s own
    // method check) — nothing to bound.
    return false;
  }
  const raw = req.headers['content-length'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const contentLength = value === undefined ? NaN : Number(value);
  if (!Number.isFinite(contentLength)) {
    return true;
  }
  return contentLength > MAX_REQUEST_BODY_BYTES;
}

function writeRequestTooLarge(res: http.ServerResponse): void {
  res.writeHead(413, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Request body too large, or of unknown/unbounded length.' },
      id: null,
    }),
  );
}

/**
 * Shared response shape for every `registerTool` handler below (review
 * finding, Low): all six tools JSON-stringify their explicit result state
 * into a single text content block (W-071: and return it as structured content) — extracted once now that there are 5
 * near-identical call sites instead of 1 (this phase's own AD-13
 * no-duplication stance, applied to the response-wrapping code too, not
 * just the compute layer).
 */
function jsonToolResult(result: object): { content: [{ type: 'text'; text: string }]; structuredContent: Record<string, unknown> } {
  // W-071: the same result as `structuredContent`, the field MCP clients read
  // structured results from, so none has to parse the text; the text block
  // stays for clients that read only text (the spec's backwards-compatible
  // form). Round-tripped through JSON so the two are identical: what the
  // text drops (an `undefined` field), the object drops too. No
  // `outputSchema` is declared: a zod copy of every result type would define
  // each shape a second time (AD-13), and the SDK would reject a reply the
  // moment the two drifted.
  const text = JSON.stringify(result);
  return { content: [{ type: 'text', text }], structuredContent: JSON.parse(text) as Record<string, unknown> };
}

/**
 * W-167 (founder, 2026-11-20): what every agent reply carries, as
 * `projectClosed`, after the human closes the project in driller. The tools
 * keep answering, so an agent mid-task keeps its map; the notice says that
 * map is no longer kept up to date.
 */
export interface ClosedProject {
  projectPath: string;
  /** When the human closed it (ISO 8601). */
  closedAt: string;
}

export interface ClosedProjectNotice extends ClosedProject {
  notice: string;
}

export const CLOSED_PROJECT_NOTICE =
  'The human closed this project in driller. These answers come from the last map indexed for it, which driller is no longer keeping up to date: no re-index, no staleness checks, and no new summaries or AI judgments until the project is reopened.';

/** W-167: `result` with `projectClosed` (`closed` and the notice) added to its JSON object; anything else (an error, an open project) unchanged. */
export function withClosedProjectNotice<T>(result: T, closed: ClosedProject | null): T {
  if (closed === null || typeof result !== 'object' || result === null) {
    return result;
  }
  const { content, isError } = result as { content?: unknown; isError?: unknown };
  if (isError === true || !Array.isArray(content) || content.length === 0) {
    return result;
  }
  const [first, ...rest] = content as { type?: unknown; text?: unknown }[];
  if (first?.type !== 'text' || typeof first.text !== 'string') {
    return result;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(first.text);
  } catch {
    return result;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return result;
  }
  const projectClosed: ClosedProjectNotice = { projectPath: closed.projectPath, closedAt: closed.closedAt, notice: CLOSED_PROJECT_NOTICE };
  return { ...result, content: [{ ...first, text: JSON.stringify({ ...parsed, projectClosed }) }, ...rest] };
}

/**
 * W-167: `server`, but every tool registered through it adds the closed
 * project's notice (`getClosedProject`, read at call time) to its reply.
 */
export function markingClosedProject(
  server: Pick<McpServer, 'registerTool'>,
  getClosedProject: () => ClosedProject | null,
): Pick<McpServer, 'registerTool'> {
  type AnyHandler = (...args: unknown[]) => unknown;
  const register = server.registerTool.bind(server) as unknown as (name: string, config: unknown, handler: AnyHandler) => unknown;
  const registerTool = (name: string, config: unknown, handler: AnyHandler) =>
    register(name, config, async (...args: unknown[]) => withClosedProjectNotice(await handler(...args), getClosedProject()));
  return { registerTool: registerTool as unknown as McpServer['registerTool'] };
}

/**
 * P4-4 phase 2b (AD-13 "Section scope"): the optional `section` input shared
 * by `lookup_node`, `trace_path`, `expand_blast_radius` and
 * `compute_diff_scope`. Omitted, each tool is exactly what it was before
 * (1.6.0). `''` is rejected as invalid input (`min(1)`: the SDK answers
 * with an `isError` tool result, "Input validation error: …", before the
 * handler runs) — the same rule main applies to an IPC `section: ''`
 * (malformed), never `unknown-section`, which is for a well-formed name that
 * isn't an allowlist entry.
 */
export const SECTION_INPUT_DESCRIPTION =
  "An indexing-scope allowlist entry, exactly as the human's Section bar shows it. Omit for the whole scope (identical to the unsectioned result).";

const sectionInput = (): z.ZodOptional<z.ZodString> =>
  z.string().min(1, 'section must not be empty; omit it for the whole scope.').optional().describe(SECTION_INPUT_DESCRIPTION);

/** P4-4 phase 2b: the shared description sentence on how a `section` is resolved. */
const SECTION_RULE_DESCRIPTION =
  "With 'section', a file belongs to the nearest (longest) allowlist entry that contains it, so with nested entries such as 'apps' and 'apps/web', the 'apps' section never holds apps/web/**; a 'section' that is not in the current allowlist returns {status: 'unknown-section', section, knownSections}, and while the map is still refreshing for a changed allowlist the result is an explicit error saying so. ";

/**
 * Registers the `trace_path` tool (Story 5.1, Phase 2) on `server` —
 * extracted (FIX-2) so a test can capture and invoke the exact registered
 * handler without binding the listener. The handler serializes
 * `computePathTraceResult` as-is, so agents get the same `parents`/`depths`
 * tree the renderer draws (AD-13).
 */
export function registerTracePathTool(server: Pick<McpServer, 'registerTool'>): void {
  server.registerTool(
    'trace_path',
    {
      title: 'Trace the call tree from an entry Node, or the call routes to a second one',
      // FIX-2: the result is the reachable call TREE, not a single path —
      // `path` is BFS visit order (consecutive entries are often siblings),
      // so agents must read `parents`/`depths` for who calls whom, exactly
      // as the renderer's highlight and step list do (AD-13).
      description:
        "Trace the call tree reachable from a query-resolved entry Node through driller's Code Map, via CALLS edges only (breadth-first, each Node visited once). The result is the reachable call tree from the entry, not a single path. " +
        "On 'found', `path` lists every reached Node id in breadth-first visit order, entry first; consecutive entries are often sibling callees, not caller and callee. " +
        '`parents` maps each reached Node id to the caller it was first reached from (the entry maps to null); use it for who calls whom. ' +
        '`depths` maps each reached Node id to its hop distance from the entry (entry = 0). ' +
        'Returns the exact same PathTraceResult the human-facing UI renders for the identical query: an explicit result state (found/ambiguous/no-path-found/error), never collapsed into a generic success/failure. ' +
        "Each Node named by name (an 'ambiguous' result's candidates, a 'no-route' result's 'from' and 'to') also carries 'displayName' ('Type.method' for a method, with its 'memberOf'; else its name). " +
        "A projectPath that is not the currently indexed project returns an 'error' result saying so, never another project's tree. " +
        "A Module id (a file's top-level code) is folded into its file and has no Code Map Node, so it never resolves as an entry and its calls are not traced; use lookup_node on it to see what that top-level code calls or uses. " +
        "Type and Interface Nodes are folded off the Code Map too, so a type's id or name never resolves as an entry: a type-only query returns no-path-found here. The human-facing UI shows this same result, adding only an 'is a type — open its detail' hint on top of it; agents should use lookup_node with the type's id to see who uses it. " +
        "With 'section', the trace runs over that section's Nodes and the CALLS edges between them alone: it never crosses into another section, and an entry outside the section is never resolved (the same result the human gets in that section). " +
        `A trace returns at most ${PATH_TRACE_MAX_NODES} Nodes, the nearest first (breadth-first); when it reached more, 'found' also carries 'totalReached', the number it reached in all, and 'parents'/'depths' cover only the Nodes returned. ` +
        "With 'to', resolved the same way as 'query', the result is only the Nodes on a call route from the entry to that Node: each is reached from the entry without passing the 'to' Node, and reaches it without passing the entry, so what the 'to' Node calls next is left out; a Node on a call loop partway along a route counts. 'found' then also carries 'target' (the 'to' Node's id), and 'parents'/'depths' give the shortest way to each Node on a route. When no chain of calls leads from the entry to the 'to' Node the result is {status: 'no-route', from, to, reverse}, 'reverse' saying whether one leads from 'to' back to the entry instead. With 'to', 'ambiguous' and 'no-path-found' carry 'role': 'from' or 'to', naming the end that did not resolve. " +
        SECTION_RULE_DESCRIPTION,
      inputSchema: z.object({
        // W-068 (1.13.0): required, like every other project-scoped tool's.
        projectPath: z.string().describe('The absolute path of the project to query — must match the currently indexed project.'),
        query: z
          .string()
          .min(1, 'query must not be empty.')
          .describe(
            "The Path Trace query — matched against Node id first, then name (a method's 'Type.method' displayName too), then a name substring.",
          ),
        section: sectionInput(),
        // W-147 (1.15.0): the second Node.
        to: z
          .string()
          .min(1, 'to must not be empty; omit it for the whole reachable tree.')
          .optional()
          .describe("A second Node to trace to, matched like 'query'. Omit for the whole call tree reachable from the entry."),
      }),
    },
    // P4-4 phase 2b: `section` is passed through as given — `undefined` when
    // omitted, which is exactly the pre-section call. W-147: likewise `to`.
    async ({ projectPath, query, section, to }) =>
      jsonToolResult(toAgentPathTraceResult(await agentOps().computePathTraceResult(projectPath, query, section, to))),
  );
}

/**
 * W-184 (1.22.0): a Node as agents get it — unchanged, plus `displayName`,
 * its name as driller shows it (`nodeDisplayName`: `Type.method` for a
 * method, else its name). Additive: `name` stays the bare identifier.
 */
function withDisplayName<T extends { name: string; memberOf?: NodeMemberOf }>(node: T): T & { displayName: string } {
  return { ...node, displayName: nodeDisplayName(node) };
}

/** W-184 (1.22.0): `lookup_node`'s reply — an `ok` result's Node with its `displayName`; anything else unchanged. */
export function toAgentNodeLookupResult(result: NodeLookupResult): NodeLookupResult {
  return result.status === 'ok' ? { ...result, node: withDisplayName(result.node) } : result;
}

/**
 * W-184 (1.22.0): `trace_path`'s reply — the UI's `PathTraceResult`, with
 * `displayName` on each Node it names by name (an `ambiguous` result's
 * candidates, a `no-route` result's ends); anything else unchanged.
 */
export function toAgentPathTraceResult(result: PathTraceResult): PathTraceResult {
  switch (result.status) {
    case 'ambiguous':
      return { ...result, candidates: result.candidates.map(withDisplayName) };
    case 'no-route':
      return { ...result, from: withDisplayName(result.from), to: withDisplayName(result.to) };
    default:
      return result;
  }
}

/** The Agent-Facing Query Surface's contract version (semver; see `startMcpServer`). */
// P5-i (founder 2026-10-15, §2.9): at first release, collapse the unreleased 1.5.0–1.11.0 series into one minor bump.
// W-039 (1.17.0): a Node whose summary attempt failed carries `summaryFailure`, its reason (additive).
// W-045 (1.18.0): a percentile tie that would overflow the top 10% is left out of `severe` (a severity value, not a shape).
// W-069 (1.19.0): get_coverage_summary pages its gap files (an optional offset; gapPathsTotal, nextOffset), additive.
// W-071 (1.20.0): every tool reply also carries its result as structuredContent, additive.
// W-180 (1.21.0): a cloud call's `summaryFailure` reason is a sentence, not the SDK's raw response body (a value, not a shape).
// W-185 (1.23.0; 1.22.0 is W-184): vendored code a project calls is a `thirdParty` Node (summaryStatus 'third-party'); callers carry `thirdPartyCalls`, additive.
// W-186 (1.24.0): a JavaScript or TypeScript Node carries `packageUses`, or `packageUsesUnread` when its file couldn't be read, additive.
export const MCP_SERVER_VERSION = '1.24.0';

/**
 * Registers the `lookup_node` tool on `server` — extracted (P4-2 phase 3a,
 * the same pattern as `registerTracePathTool`) so a test can capture and
 * invoke the exact registered handler, folded-Module argument included,
 * without binding the listener. Each getter is read at call time.
 *
 * P4-4 phase 2b: `getSectionCodeMap` is called only for a lookup WITH a
 * `section` — a call without one never touches the section memo, and is
 * byte-for-byte the pre-section lookup.
 */
export function registerLookupNodeTool(
  server: Pick<McpServer, 'registerTool'>,
  getActiveCodeMapNodes: () => CodeMapNode[] | undefined,
  deriveLiveNode: (cached: CodeMapNode) => CodeMapNode,
  getActiveFoldedModules: () => FoldedModule[] | undefined,
  // P4-2 phase 3b: the live `activeFoldedTypes`, read at call time too.
  getActiveFoldedTypes: () => FoldedType[] | undefined,
  // P4-4 phase 2b: `index.ts`'s memoized `getSectionCodeMap`.
  getSectionCodeMap: (section: string) => SectionCodeMapResult,
): void {
  server.registerTool(
    'lookup_node',
    {
      title: 'Look up a Code Map Node',
      description:
        "Look up a single Node from driller's Code Map by its stable id (qualified name). Returns the exact same shape the human-facing UI shows for that Node, including its full Risk Overlay signals and summary staleness (summaryStatus) — nothing is computed differently for this surface than for the renderer. " +
        `The 'blast-radius' signal's value is a bounded count, not total impact: the distinct Nodes within ${BLAST_RADIUS_DEFAULT_HOPS} hops that this Node reaches (following edges forward) or that reach it (following edges backward), each direction searched separately — Nodes that merely share a caller or callee with it are not counted. ` +
        "Every deterministic signal carries a 'severity': 'severe' means the value crossed driller's severe threshold; 'moderate' means only \"not severe\" — it covers every value below that threshold, including trivial ones, and is not a claim that the value is risky. " +
        `'testedBy', when present, lists tests that provably exercise this Node: 'tests' are test functions or methods (or, with 'topLevel', a test file's top-level test code) that call it through an import-resolved call edge, capped at ${TESTED_BY_MAX_TESTS} with 'totalTests' giving the full count; 'files' are test files the index links to this Node's file. Name-only matches never count. Tests are not Code Map Nodes: looking up a test's id returns not-found; open its file and line range instead. An absent 'testedBy' means no test link was found, NOT that the Node is untested: the index's test links are incomplete, so never report a Node as untested or infer coverage from their absence. ` +
        "A class, struct or interface method is a Code Map Node of kind 'Function'; its 'memberOf' is {id, name, implements?}: the type it is defined in (its backend parent_class and DEFINES_METHOD edge agree), and the folded Interface/Type ids that type implements through IMPLEMENTS edges — what the type implements, never a claim that this method is one of the interface's members. A Node defined in no type has no 'memberOf'. The reply's Node also carries 'displayName', its name as driller shows it: 'Type.method' for a method, else 'name'; 'name' stays the bare identifier and 'id' is unchanged. " +
        "'fileTopLevel', when present, lists what this Node's file's top-level code (code outside any function, e.g. module-level calls and registrations) calls or uses: Code Map Node ids with the edge kind. " +
        "'calledAtLoadBy', when present, lists the files whose top-level code calls or uses this Node — a Node called only at load time (main(), route registration, init hooks) has no Code Map caller, so this is where its caller is named. " +
        "Module Nodes (a file's top-level code) are folded into their file and are not Code Map Nodes: looking up a Module's id returns {status: 'folded', folded: true, kind: 'Module', nodeId, file, uses, usesTypes} (no 'node'), where 'uses' is the Code Map Nodes that top-level code calls or uses and 'usesTypes' the folded types it uses: check status === 'folded'; folded: true is also set. A folded Module's edges do not count toward any Node's blast radius, and a changed Module is not a changed Node. " +
        "'usesTypes', when present, lists the Type and Interface ids (with name and kind) this Node uses through a real USAGE edge — never inferred from its signature. " +
        `Type and Interface Nodes are folded off the Code Map as contracts: looking up a type's id returns {status: 'folded', folded: true, kind: 'Type' | 'Interface', nodeId, name, file, startLine, endLine, usedBy, usedByTotal, usedByKinds, implements, implementedBy, refersTo, referencedByTypes} (no 'node'), where 'usedBy' is up to ${FOLDED_TYPE_LOOKUP_MAX_USED_BY} ids of Code Map Nodes that use it through a USAGE edge (usedByTotal is the full count, usedByKinds its breakdown by Node kind); 'implements'/'implementedBy' are folded type ids it extends or implements, and that extend or implement it (Interface/Type IMPLEMENTS edges only: Classes are not Code Map Nodes, so a class implementing it is not listed); 'refersTo'/'referencedByTypes' are folded type ids it refers to, and that refer to it, through USAGE edges. A type's edges do not count toward any Node's blast radius, and a changed type is not a changed Node. ` +
        "'fileTopLevelTypes', when present on a Node, lists the folded types its file's top-level code uses. " +
        `'similarTo', when present, lists other production Functions in other files that the index's own SIMILAR_TO edge marks as near-duplicates of this one ({id, name, file, score}, 'name' as driller shows it, 'Type.method' for a method, score being the backend's jaccard token overlap, at least ${SIMILAR_TO_MIN_JACCARD}), highest score first, capped at ${SIMILAR_TO_MAX_ENTRIES} with 'similarToTotal' giving the full count; each id is a Code Map Node id. Similarity is structural (token overlap), not a claim they behave the same; same-file pairs and test code are never listed, and nothing is inferred beyond SIMILAR_TO. An absent 'similarTo' means no such pair was found (or the index has no SIMILAR_TO edges). ` +
        "'thirdParty': true, when present, marks vendored code (a third_party/, 3rdparty/, extern/, external/, deps/ or vendor/ folder, or a *.min.js bundle) that project code calls directly: it is on the map only as the edge of the project, so it has no outgoing edges (nothing it calls is shown, and a trace stops at it), no risk signals, and summaryStatus 'third-party' with no summary (driller never sends vendored code to a model). Vendored code nothing in the project calls, and the rest of a vendored library, is not on the map at all. " +
        "'thirdPartyCalls', when present, lists the third-party Nodes this Node calls through a real CALLS edge ({id, name, file}, 'name' as driller shows it, 'Type.method' for a method), one entry per callee, sorted by name; each id is a Code Map Node with 'thirdParty': true. Calls into packages (node_modules and the like) leave no trace in the index, so they are never listed here (see 'packageUses'): an absent 'thirdPartyCalls' does not mean the Node calls no outside code. " +
        "'packageUses', when present, lists the names this Node's own lines use that its file imports from a package, a Node built-in, or a vendor folder the index skips ({name, imported, from}: the name as the code writes it, the export it is ('default', or '*' for the whole module), and the module or vendor file), sorted by 'from'. It is read from the source file's imports, not from the index: a heuristic, never an edge, so no trace, blast radius, metric or risk signal counts it. JavaScript and TypeScript only; type-only uses are left out, and so is a package reached through another variable of the file. " +
        "'packageUsesUnread', when present, says why a JavaScript or TypeScript Node's file could not be read for them: 'unreadable', 'syntax-error', or 'not-located' (the function is no longer at its indexed lines, usually because the file changed since the index). An absent 'packageUses' is NOT proof the Node uses no package. " +
        "'testCoverageAvailable': true, when present, means the project's coverage/lcov.info has line data for this Node's file; it says nothing about a percentage, and nothing about whether this Node ran. " +
        "'testCoverageHit': true, when present, means the function was entered at least once by tests (LCOV): a function record (FN/FNDA) starting in this Node's range has a call count above 0, and the file is not newer than the report. It is the only coverage claim made about the Node itself; line hits alone never set it, because loading a module hits a declaration's own line even when no test calls it. An absent 'testCoverageHit' is NOT evidence the Node is untested: the report may lack function records, be older than the file, or not list it. An absent 'testCoverageAvailable' means there is no LCOV data for the file at all (no coverage/lcov.info, an unparseable one, or a report that doesn't list the file). " +
        `'coChangesWith', when present, lists the files this Node's own file has a history of changing alongside, from the index's own FILE_CHANGES_WITH edges ({file, coChanges, score}, coChanges being the commits that touched both and score how often one changed when the other did, 0-1). It is history, not structure: it does not mean either file calls or imports the other. Only pairs with at least ${CO_CHANGE_MIN_COMMITS} shared commits and a score of at least ${CO_CHANGE_MIN_SCORE} are listed, test files are excluded on both sides, and the Node's own file is never listed; most shared commits first, capped at ${CO_CHANGE_MAX_ENTRIES} with 'coChangesWithTotal' giving the full count. An absent 'coChangesWith' means no pair qualified — including a project with no git history, or an index without FILE_CHANGES_WITH edges. ` +
        "With 'section', the Node is the one the human sees in that section: every deterministic signal's severity and the blast-radius count are computed over that section alone (its own severity cut, and only Nodes and edges inside it); the 'llm-judgment' and 'ingested' signals and the summary come from driller's stored records and are the same with or without a section; and the section-scoped links ('similarTo', 'usesTypes', 'fileTopLevel', 'fileTopLevelTypes', 'calledAtLoadBy', and a folded type's 'usedBy' and type links, or a folded Module's 'uses') name only ids inside the section; 'testedBy' and the test-coverage flags are the same as without a section. " +
        "An id that exists in the whole scope but belongs to another section (a folded Module or type by its file) returns {status: 'not-in-section', nodeId, section, nodeSection}, never not-found; 'nodeSection' is the section that holds it. " +
        `With 'section', 'crossSectionCalls', when present, lists this Node's callees in other sections of the allowlist ({id, name, section}, 'name' as driller shows it, 'Type.method' for a method): its real outgoing CALLS edges whose target another section holds (the calls the section's own edges leave out), one entry per callee, sorted by section, then name, capped at ${CROSS_SECTION_CALLS_MAX} with 'crossSectionCallsTotal' giving the full count; look one up with that 'section', or without one. A callee outside the allowlist is never listed, callers in other sections are not listed, and both fields are absent when there is none and always absent without 'section'. ` +
        SECTION_RULE_DESCRIPTION,
      inputSchema: z.object({
        nodeId: z.string().describe("The Node's stable id (qualified name), as shown in the Code Map."),
        section: sectionInput(),
      }),
    },
    async ({ nodeId, section }) =>
      jsonToolResult(toAgentNodeLookupResult(
        section === undefined
          ? lookupNode(
              nodeId,
              getActiveCodeMapNodes(),
              deriveLiveNode,
              getActiveFoldedModules() ?? [],
              getActiveFoldedTypes() ?? [],
            )
          : lookupNodeInSection(nodeId, section, getSectionCodeMap(section), deriveLiveNode, {
              nodes: getActiveCodeMapNodes(),
              foldedModules: getActiveFoldedModules() ?? [],
              foldedTypes: getActiveFoldedTypes() ?? [],
            }),
      )),
  );
}

/**
 * Registers the `expand_blast_radius` tool (Story 5.1, Phase 2) on `server` —
 * extracted (P4-4 phase 2b, the `registerTracePathTool` pattern) so a test
 * can capture and invoke the exact registered handler without binding the
 * listener.
 */
export function registerExpandBlastRadiusTool(server: Pick<McpServer, 'registerTool'>): void {
  server.registerTool(
    'expand_blast_radius',
    {
      title: 'Expand blast radius from a Node set',
      description:
        "Compute hop-distance blast radius expansion from a seed set of Node ids through driller's Code Map. Returns the exact same BlastRadiusExpansionResult the human-facing UI would get for the identical seed set — an explicit result state (resolved/error), never collapsed into a generic success/failure. " +
        "Hop distances are per direction and unbounded: each Node's distance is the smaller of its forward (seed reaches it) and backward (it reaches a seed) distance from the nearest seed, never a path that mixes directions, so Nodes that only share a caller or callee with a seed are not returned. Seeds are excluded. " +
        `Filtering to distances 1..${BLAST_RADIUS_DEFAULT_HOPS} for a single seed gives exactly the Node set that seed's 'blast-radius' signal counts. ` +
        "A Module id (a file's top-level code) is folded into its file and has no Code Map Node: as a seed it reaches nothing, and Module edges are never walked. " +
        "Type and Interface ids are folded off the Code Map the same way: as seeds they reach nothing, and type (USAGE) edges are never walked. " +
        "With 'section', hop distances are walked over that section's Nodes and the edges between them alone (the same graph its blast-radius counts use): nothing outside the section is returned, and a seed outside it reaches nothing. " +
        SECTION_RULE_DESCRIPTION,
      inputSchema: z.object({
        projectPath: z.string().describe('The absolute path of the project to query — must match the currently indexed project.'),
        nodeIds: z
          .array(z.string())
          // W-097 (1.16.0): the one seed cap the renderer's path keeps too.
          .max(BLAST_RADIUS_SEED_MAX, `nodeIds must not exceed ${BLAST_RADIUS_SEED_MAX} entries.`)
          .describe('The seed Node ids to expand blast radius from. May be empty.'),
        section: sectionInput(),
      }),
    },
    // P4-4 phase 2b: `section` passed through (`undefined` when omitted — the pre-section call).
    async ({ projectPath, nodeIds, section }) =>
      jsonToolResult(agentOps().computeBlastRadiusExpansionResult(projectPath, nodeIds, section)),
  );
}

/**
 * P4-7h (founder decision 2026-10-05): at most this many `relations` go to
 * agents — the strongest pairs (the listing is already sorted strongest
 * first). The renderer, over IPC, keeps every pair.
 */
export const AGENT_ENTRY_RELATIONS_MAX = 50;

/**
 * P4-7c: the `list_entry_candidates` tool's description — exported so a test
 * pins what it promises (a heuristic over indexed code, what `none` means,
 * the reason kinds, and which callers count).
 */
export const LIST_ENTRY_CANDIDATES_DESCRIPTION =
  "List candidate entry points of the project's Code Map: where to start reading. This is a heuristic over indexed code, never a claim that a Node is the program's entry point: a candidate is a Code Map Node with no caller among the Code Map's in-scope Nodes (indexed code within the indexing scope), ranked by how many Nodes it reaches. " +
  "A caller is another Code Map Node with a CALLS or USAGE edge into it: USAGE counts as a caller (so a component rendered through JSX is not a candidate), IMPORTS does not, and a self-call is ignored. Load-time calls from a file's top level (main(), app.whenReady().then(createWindow), ipcMain.handle(channel, handler)) do NOT count as callers, because that is how programs start: they are named in the reason instead. " +
  `'reach' is the number of distinct Nodes the candidate reaches forward over CALLS and USAGE edges, itself excluded. Nodes reaching fewer than ${ENTRY_CANDIDATE_MIN_REACH} are dropped. ` +
  "Nodes the engineer pinned as entry points in the driller app come first, in the order they were pinned, whatever their callers or reach (each with its real reach). " +
  `Returns an explicit result state: {status: 'found', candidates, totalQualifying, relations, relationsTotal, hiddenPinIds?}, the pinned candidates first, then the others ordered by reach (highest first) then id, at most ${ENTRY_CANDIDATE_MAX} of those, with 'totalQualifying' counting the pinned ones plus every other qualifying Node before that cap; {status: 'none', hiddenPinIds?} when no Node qualifies and none is pinned (for example fully cyclic code, or every root reaching fewer than ${ENTRY_CANDIDATE_MIN_REACH} Nodes), which means no qualifying Node, NOT that the code has no entry point; or {status: 'error', message}. ` +
  "'relations' lists, for each pair of listed candidates (pinned ones included) whose forward reach overlaps, {a, b, sharedReach}: a < b by id, and sharedReach the number of Nodes both reach over CALLS and USAGE edges, neither of the two counted. It is a shared-reach count, NOT a call: neither candidate calls the other because of it. Pairs with no common Node are left out (never a 0); sorted by sharedReach (highest first), then a, then b; [] with one candidate. " +
  `Only the ${AGENT_ENTRY_RELATIONS_MAX} strongest pairs are returned here; 'relationsTotal' is how many pairs there are (the human-facing UI gets them all). With 'section', it uses that section's own reach. ` +
  "'hiddenPinIds' (present only when not empty) lists pinned Node ids that are not on the Code Map (for example renamed or deleted, or out of scope): they are never candidates. " +
  "Each candidate is {id, name, displayName, file, startLine, endLine, reach, reason}, plus 'memberOf' for a method (see lookup_node; 'displayName' is then 'Type.method'). Reason kinds: 'pinned' (the engineer pinned it as an entry point); 'no-callers' (no Code Map Node calls or uses it in indexed code); when files' top-level code calls or uses it at load time, a 'no-callers' reason also carries 'loadedBy' " +
  `(those files, sorted, at most ${ENTRY_CANDIDATE_LOADED_BY_MAX}) and 'loadedByTotal' (how many there are). ` +
  "Test code is never a candidate and never counted in reach. Files whose name contains 'harness' or 'fixture' are never suggested (pin one to list it). The result is the exact same EntryCandidatesResult the human-facing UI gets for the identical request, except that 'relations' is cut to the strongest pairs (with 'relationsTotal'). " +
  "With 'section', candidates and reach are computed from that section's own Nodes and the edges between them, never by filtering the whole-scope result: a Node whose only callers are in another section is a candidate in its own section, and 'loadedBy' names only files inside the section. A pinned Node in another section is not listed there (nor in 'hiddenPinIds'). " +
  SECTION_RULE_DESCRIPTION;

/**
 * P4-7h: `computeEntryCandidatesResult`'s result as the `list_entry_candidates`
 * tool returns it — a `found` result's `relations` cut to the first
 * `AGENT_ENTRY_RELATIONS_MAX` and `relationsTotal` (how many pairs there
 * were) after them, and (W-184) each candidate's `displayName`; every other
 * result, and every other field, unchanged.
 */
export function toAgentEntryCandidatesResult(result: EntryCandidatesResult): EntryCandidatesResult {
  if (result.status !== 'found') {
    return result;
  }
  const { hiddenPinIds, ...rest } = result;
  return {
    ...rest,
    candidates: result.candidates.map(withDisplayName),
    relations: result.relations.slice(0, AGENT_ENTRY_RELATIONS_MAX),
    relationsTotal: result.relations.length,
    ...(hiddenPinIds === undefined ? {} : { hiddenPinIds }),
  };
}

/**
 * Registers the `list_entry_candidates` tool (P4-7c, AD-13 (f)) on `server`
 * — the `registerExpandBlastRadiusTool` pattern. The handler serializes
 * `computeEntryCandidatesResult`, the same function the `entryCandidates:list`
 * IPC channel's Graph Service handler calls, so the two answers are
 * identical (FR-15).
 */
export function registerListEntryCandidatesTool(server: Pick<McpServer, 'registerTool'>): void {
  server.registerTool(
    'list_entry_candidates',
    {
      title: 'List candidate entry points',
      description: LIST_ENTRY_CANDIDATES_DESCRIPTION,
      inputSchema: z.object({
        projectPath: z.string().describe('The absolute path of the project to query — must match the currently indexed project.'),
        section: sectionInput(),
      }),
    },
    // `section` passed through (`undefined` when omitted — the whole scope).
    // P4-7h: the same result, its relations cut for agents.
    async ({ projectPath, section }) =>
      jsonToolResult(toAgentEntryCandidatesResult(agentOps().computeEntryCandidatesResult(projectPath, section))),
  );
}

/** W-069: at most this many gap files per `get_coverage_summary` reply. */
export const AGENT_GAP_PATHS_PAGE_MAX = 500;

/** `get_coverage_summary`'s result: an `ok` one carries the total and the next page's offset whenever its gap files do not all fit. */
export type AgentCoverageSummaryResult =
  | Exclude<CoverageSummaryResult, { status: 'ok' }>
  | (Extract<CoverageSummaryResult, { status: 'ok' }> & { gapPathsTotal?: number; nextOffset?: number });

/**
 * W-069: `getCoverageSummaryResult`'s result as the `get_coverage_summary`
 * tool returns it. A large repo can have thousands of gap files, and they
 * all went into one reply; now an `ok` result carries one page of them, from
 * `offset`, at most `AGENT_GAP_PATHS_PAGE_MAX`. When the list does not fit in
 * one page, `gapPathsTotal` says how many there are and `nextOffset` where
 * the next page starts (absent on the last). The counts are never paged. A
 * list that fits, read from the start, is returned exactly as before.
 */
export function toAgentCoverageSummaryResult(result: CoverageSummaryResult, offset: number): AgentCoverageSummaryResult {
  if (result.status !== 'ok') {
    return result;
  }
  const all = result.coverage.gapPaths;
  if (offset === 0 && all.length <= AGENT_GAP_PATHS_PAGE_MAX) {
    return result;
  }
  const end = offset + AGENT_GAP_PATHS_PAGE_MAX;
  return {
    status: 'ok',
    coverage: { ...result.coverage, gapPaths: all.slice(offset, end) },
    gapPathsTotal: all.length,
    ...(end < all.length ? { nextOffset: end } : {}),
  };
}

/** Registers the `get_coverage_summary` tool (Story 5.1, Phase 2); W-069: extracted, and paged. */
export function registerGetCoverageSummaryTool(server: Pick<McpServer, 'registerTool'>): void {
  server.registerTool(
    'get_coverage_summary',
    {
      title: 'Get the index coverage summary',
      description:
        "Retrieve the current index's coverage-check summary (skipped/parse-partial file counts and gap paths) for a project. Returns an explicit result state: 'ok' with the coverage summary, 'unavailable' when the project is indexed but no coverage summary was captured (distinct from an error), or 'error' when the project isn't the currently indexed one. " +
        `'gapPaths' holds at most ${AGENT_GAP_PATHS_PAGE_MAX} files, from 'offset' (default 0); when the list does not fit in one reply, 'gapPathsTotal' is how many gap files there are and 'nextOffset' (absent on the last page) is the offset to ask for next. The counts always describe the whole index.`,
      inputSchema: z.object({
        projectPath: z.string().describe('The absolute path of the project to query — must match the currently indexed project.'),
        offset: z
          .number()
          .int()
          .min(0, 'offset must not be negative.')
          .optional()
          .describe("Where in the gap-file list to start: 0 (the default) for the first page, or a reply's 'nextOffset' for the next."),
      }),
    },
    async ({ projectPath, offset }) => jsonToolResult(toAgentCoverageSummaryResult(agentOps().getCoverageSummaryResult(projectPath), offset ?? 0)),
  );
}

/**
 * Registers the `compute_diff_scope` tool (Story 5.1, Phase 2) on `server` —
 * extracted (P4-4 phase 2b) like `registerExpandBlastRadiusTool`.
 */
export function registerComputeDiffScopeTool(server: Pick<McpServer, 'registerTool'>): void {
  server.registerTool(
    'compute_diff_scope',
    {
      title: 'Compute the diff-scoped Node set',
      description:
        "Compute the diff-scoped Node set for a project against a base ref (or an auto-resolved default branch). Returns the exact same DiffScopeResult the human-facing UI would get for the identical request — an explicit result state (resolved/no-changes/not-a-git-repo/no-base-ref-resolvable/error), never collapsed into a generic success/failure. " +
        "A resolved result's optional 'topLevelFiles' lists changed files whose only content on the map is folded top-level code (no Code Map Node), so a top-level-only change is named rather than reported as zero changed Nodes. " +
        "A resolved result's optional 'changedContracts' lists the folded Types/Interfaces whose own lines the diff " +
        "changed (types are not Code Map Nodes, so a type-only change would otherwise read as zero changed Nodes), " +
        "most dependents first: each is {id, name, kind: 'Type' | 'Interface', file, dependentCount, dependentIds}. " +
        "'dependentIds' are the in-scope Code Map Nodes with a real USAGE edge into the type (sorted, unique, at most " +
        `${CHANGED_CONTRACT_MAX_DEPENDENT_IDS}); 'dependentCount' is always their full number. ` +
        "Dependents are affected, not changed: they are not in 'nodeIds'. " +
        "'changedContractsApproximate: true' means approximate: couldn't read line ranges for some changed file, so " +
        "every type in it was counted (may over-report, never hides a contract). " +
        "'topLevelFiles' leaves out a file whose every change lies inside a type. " +
        // P5-a: no result shape change (an 'error' state), so MCP_SERVER_VERSION is unchanged.
        "If the project's checkout (git HEAD) moved since it was indexed, the result is an 'error' saying so instead of a diff, and driller re-indexes the project; call again once the re-index has finished. If that re-index didn't complete, the error says so instead (the project needs a Retry or a re-open in the app). " +
        "With 'section', the changed Nodes, changed contracts (and their dependents) and top-level-only files are only that section's own, matched against its Nodes alone; changed Nodes in other sections are never in 'nodeIds'. Instead, a resolved result's optional 'changedInOtherSections' counts them: [{section, changedNodes, changedContracts, topLevelFiles}], one entry per other allowlist section in the SAME git repository as 'section' with at least one change, each count being what that section's own result would hold (its changed Nodes, changed contracts and top-level-only files, by the same nearest-section rule); sorted by the sum of the three (highest first), then by section. A section in another git repository (or in none) is never listed: it is not part of this diff. It is absent when there are none and always absent without 'section'; nothing outside the allowlist is counted. " +
        SECTION_RULE_DESCRIPTION,
      inputSchema: z.object({
        projectPath: z.string().describe('The absolute path of the project to query — must match the currently indexed project.'),
        baseRef: z
          .string()
          .optional()
          .describe('The branch/commit to diff against. Omit to auto-resolve a default branch.'),
        section: sectionInput(),
      }),
    },
    async ({ projectPath, baseRef, section }) => {
      // Review finding (Low): mirrors the renderer's own established base-ref
      // normalization (Story 3.1, Phase 2) — a trimmed-empty string means
      // "omit," triggering auto-resolution, exactly like the tool's own
      // description promises. Without this, `baseRef: ''` would pass through
      // as `''` rather than `undefined`, diverging from that documented
      // behavior.
      const trimmedBaseRef = baseRef?.trim();
      const result = await agentOps().computeDiffScopeResult(
        projectPath,
        trimmedBaseRef && trimmedBaseRef.length > 0 ? trimmedBaseRef : undefined,
        // P4-4 phase 2b: `undefined` when omitted — the pre-section call.
        section,
      );
      return jsonToolResult(result);
    },
  );
}

/**
 * Builds the `McpServer`, registers all six tools (`lookup_node` plus
 * Phase 2's `trace_path`/`expand_blast_radius`/`compute_diff_scope`/
 * `get_coverage_summary`, and P4-7c's `list_entry_candidates`), and starts the `127.0.0.1`-bound HTTP listener —
 * called once at subprocess boot (`index.ts`), never gated on a project
 * being indexed first (Always).
 *
 * `getActiveCodeMapNodes` is a closure over `index.ts`'s own module-level
 * `activeCodeMapNodes`, not a value captured once at call time: that `let`
 * is reassigned on every `graphService:index` request and reset to
 * `undefined` on re-index (its own doc comment there), and this server is
 * constructed long before the first one ever completes. A captured value
 * would freeze at whatever it was during this call (always `undefined`,
 * since indexing hasn't happened yet) and never observe a later index
 * finishing — a live getter is the only correct shape here. The four Phase 2
 * tools need no equivalent getter parameter: their compute functions
 * (`computePathTraceResult`/`computeBlastRadiusExpansionResult`/
 * `computeDiffScopeResult`/`getCoverageSummaryResult`) live in `index.ts`
 * itself and already close over that module's own live state directly.
 *
 * `registerTool` below can throw synchronously (a malformed tool config,
 * etc.) — deliberately left uncaught so that failure propagates to the
 * caller's own try/catch (`index.ts`, review round 1, Low) rather than being
 * silently swallowed; one server is built at startup for exactly that. Each
 * HTTP request is then answered by a server and transport of its own
 * (`mcp-http.ts`, GHSA-jm63-cq47-j5jp): a shared one could hand one agent's
 * reply to another.
 *
 * `postMcpServerStatus` (Story 5.2) is called exactly once from the listener's
 * own bind/error paths: `{state: 'listening', port}` from `httpServer.listen`'s
 * successful-bind callback, `{state: 'unavailable', message}` from
 * `httpServer.on('error', ...)`. This is the one gap Story 5.1 left: the
 * Graph Service subprocess itself can stay `'alive'`/`'indexed'` while this
 * listener silently fails to bind or crashes — before this, nothing told main
 * or the renderer.
 *
 * Returns a close function (review round 1, Medium) — `index.ts`'s
 * `finishShutdown` calls it so this listener is released on a clean
 * subprocess shutdown, the same resource-release discipline
 * `disposeModelContext` already established for this file.
 */
export function startMcpServer(
  getActiveCodeMapNodes: () => CodeMapNode[] | undefined,
  postMcpServerStatus: (message: McpServerStatusMessage) => void,
  deriveLiveNode: (cached: CodeMapNode) => CodeMapNode,
  // P4-2 phase 3a: the live `activeFoldedModules`, a getter for the same
  // reason `getActiveCodeMapNodes` is one.
  getActiveFoldedModules: () => FoldedModule[] | undefined,
  // P4-2 phase 3b: the live `activeFoldedTypes`, a getter for the same reason.
  getActiveFoldedTypes: () => FoldedType[] | undefined,
  // P4-4 phase 2b: `index.ts`'s memoized section build, for `lookup_node`
  // with a `section` only.
  getSectionCodeMap: (section: string) => SectionCodeMapResult,
  // W-167: the closed project's notice, `null` while it is open.
  getClosedProject: () => ClosedProject | null = () => null,
): () => Promise<void> {
  // Phase 1 shipped '1.0.0' as the documented v1 contract covering
  // `lookup_node` alone. Phase 2 bumps the MINOR version (semver:
  // backward-compatible addition, no existing tool's shape changed) to
  // reflect the four newly added tools — the v1 contract is extended, never
  // replaced (Acceptance Criteria). P4-2 phase 3a bumps it again (1.2.0):
  // `lookup_node` gains the folded-Module result and the `fileTopLevel`/
  // `calledAtLoadBy` Node fields, and `compute_diff_scope` gains
  // `topLevelFiles` — all additive. P4-2 phase 3b (1.3.0): `lookup_node`
  // gains the folded-type result and the `usesTypes`/`fileTopLevelTypes`
  // Node fields, and the folded-Module result gains `kind: 'Module'` and
  // `usesTypes`. Additive for a client that reads fields, but a client
  // comparing the folded-Module result's exact shape (deep equality against
  // `{status, folded, nodeId, file, uses}`) will see the two new fields.
  // P4-2 phase 3c (1.4.0): `compute_diff_scope`'s resolved result gains
  // `changedContracts` and `changedContractsApproximate` — additive, absent
  // when not applicable. One behaviour change: `topLevelFiles` now leaves
  // out a file whose every change lies inside a type (a contract-only
  // change, named in `changedContracts` instead).
  // P4-2 phase 4 (1.5.0): `lookup_node`'s Node gains `similarTo` and
  // `similarToTotal` — additive, absent when not applicable.
  // (1.12.0): `lookup_node`'s Node gains `coChangesWith` and
  // `coChangesWithTotal` — additive, absent when nothing qualifies.
  // W-068 (1.13.0): `trace_path` requires `projectPath`, like every other
  // project-scoped tool, and a project that is not the indexed one is an
  // explicit 'error'. Breaking for a caller that omitted it; a minor bump
  // only because the 1.x series is unreleased (P5-i).
  // P4-3 phase 5 (1.6.0): `lookup_node`'s Node gains `testCoverageAvailable`
  // and `testCoverageHit` — additive, `true` or absent (never `false`).
  // P4-4 phase 2b (1.7.0): `lookup_node`, `trace_path`, `expand_blast_radius`
  // and `compute_diff_scope` gain an optional `section` (AD-13 "Section
  // scope"); `lookup_node` gains the `not-in-section` and `unknown-section`
  // states and the others `unknown-section`, all reachable only with it. A
  // call without `section` is byte-for-byte what 1.6.0 returned. (The P4-4f
  // spec, written before P4-3f took 1.6.0, says 1.5.0 → 1.6.0; the intent —
  // one additive minor bump — is kept.)
  // P4-4 phase 3a (1.8.0): with a `section`, `lookup_node`'s Node gains
  // `crossSectionCalls` / `crossSectionCallsTotal` and `compute_diff_scope`'s
  // resolved result gains `changedInOtherSections` — additive, absent when
  // empty, and never present on a call without `section` (still
  // byte-for-byte 1.6.0's result). Founder decisions (2026-10-03), still
  // 1.8.0 since nothing has been released since: `changedInOtherSections`
  // entries are {section, changedNodes, changedContracts, topLevelFiles},
  // same-repository sections only.
  // P4-7c (1.9.0): the new `list_entry_candidates` tool (AD-13 (f)), with
  // the same optional `section`. Additive: no existing tool changes.
  // P4-7g (1.10.0): `list_entry_candidates` ranks the engineer's pins first
  // (reason kind 'pinned') and may carry `hiddenPinIds`. Without pins its
  // result is byte-for-byte 1.9.0's.
  // P4-7h (1.11.0): `list_entry_candidates`' `found` result gains
  // `relations` (the shared reach between listed candidates; `[]` with one
  // candidate) — additive for a client that reads fields; a client comparing
  // the `found` result's exact shape will see the new field. Founder decision
  // (2026-10-05): agents get the 50 strongest pairs plus `relationsTotal`
  // (IPC keeps every pair) — still 1.11.0, since the 1.1x series is
  // unreleased.
  // W-167 (1.14.0): after the human closes the project, every reply gains
  // `projectClosed` ({projectPath, closedAt, notice}) — additive, absent
  // while the project is open.
  // W-147 (1.15.0): `trace_path` gains an optional `to` — the call routes
  // to a second Node — with the new 'no-route' state and a `role` on
  // 'ambiguous'/'no-path-found', all reachable only with `to`. A call
  // without `to` is byte-for-byte 1.14.0's.
  // W-097 (1.16.0): `expand_blast_radius` accepts up to BLAST_RADIUS_SEED_MAX
  // (10,000) seed ids, up from 1,000 — the one cap the renderer's path keeps.
  // W-095 (1.16.0): a `trace_path` 'found' result returns at most
  // PATH_TRACE_MAX_NODES Nodes, the nearest first, with `totalReached` when
  // it reached more — additive, absent within the cap.
  // GHSA-jm63-cq47-j5jp: a server of its own for every request
  // (`mcp-http.ts`), built here so each carries every tool.
  const buildServer = (): McpServer => {
    const mcpServer = new McpServer({ name: 'driller-code-map', version: MCP_SERVER_VERSION });
    // W-167: every tool is registered through this, so each reply says when
    // the project is closed.
    const server = markingClosedProject(mcpServer, getClosedProject);

    registerLookupNodeTool(
      server,
      getActiveCodeMapNodes,
      deriveLiveNode,
      getActiveFoldedModules,
      getActiveFoldedTypes,
      getSectionCodeMap,
    );

    // Story 5.1 (Phase 2): the remaining four operations. Each handler calls
    // straight into its already-exported, already-reviewed compute function
    // from `index.ts` (AD-13) — never a second copy of any operation's logic —
    // mirroring `lookup_node`'s own JSON-stringified-result pattern above.
    // Unlike `lookup_node` (Phase 1, not retrofitted — Design Notes), each of
    // these three project-scoped tools takes `projectPath` as an explicit
    // input, mirroring their existing IPC contracts exactly (Always): an
    // external agent must state which project it's querying, same as the
    // renderer does.

    registerTracePathTool(server);

    registerExpandBlastRadiusTool(server);

    // P4-7c: the sixth tool, shared with the renderer's `entryCandidates:list`.
    registerListEntryCandidatesTool(server);

    registerComputeDiffScopeTool(server);

    registerGetCoverageSummaryTool(server);
    return mcpServer;
  };

  // Built once here, unused, so a malformed tool definition still throws at
  // startup into `index.ts`'s try/catch rather than failing every request.
  buildServer();
  const handleMcpRequest = createMcpRequestHandler(buildServer);

  const nodeHandler = toNodeHandler({
    fetch: async (request: Request): Promise<Response> => {
      // Origin validation — first independent layer, applied to every
      // request regardless of the no-auth-for-v1 decision (Always).
      const originRejection = originValidationResponse(request, localhostAllowedOrigins());
      if (originRejection) {
        return originRejection;
      }

      // Host validation — second, independent layer (defense-in-depth
      // against DNS-rebinding, CVE-2025-49596). Never skipped or treated as
      // redundant with the Origin check above, even though Origin already
      // passed (Always).
      const hostRejection = hostHeaderValidationResponse(request, localhostAllowedHostnames());
      if (hostRejection) {
        return hostRejection;
      }

      return handleMcpRequest(request);
    },
  });

  const httpServer = http.createServer((req, res) => {
    if (contentLengthExceedsLimit(req)) {
      writeRequestTooLarge(res);
      return;
    }
    void nodeHandler(req, res);
  });

  httpServer.headersTimeout = HEADERS_TIMEOUT_MS;
  httpServer.requestTimeout = REQUEST_TIMEOUT_MS;
  httpServer.timeout = SOCKET_IDLE_TIMEOUT_MS;

  httpServer.on('error', (error: NodeJS.ErrnoException) => {
    // Console logging stays separate from the posted UI message (review
    // finding, Low): a developer reading this log wants the full technical
    // detail (and, for the generic branch, the original `Error` object with
    // its stack trace) — the UI message is deliberately shorter, clean,
    // non-redundant copy (review finding, Low: the earlier version restated
    // "unavailable" inside a message already shown after an "unavailable:"
    // prefix, and referenced "this instance," which doesn't read as
    // end-user copy).
    if (error.code === 'EADDRINUSE') {
      console.error(
        `[mcp-server] port ${MCP_SERVER_PORT} is already in use — likely a second driller instance already running. The Agent-Facing Query Surface will not be available in this instance.`,
      );
      postMcpServerStatus({
        type: 'graphService:mcpServerStatus',
        state: 'unavailable',
        message: `Port ${MCP_SERVER_PORT} may already be in use by another driller window. Retry will restart driller's background service.`,
        at: new Date().toISOString(),
      });
      return;
    }
    console.error('[mcp-server] failed to start the Agent-Facing Query Surface:', error);
    postMcpServerStatus({
      type: 'graphService:mcpServerStatus',
      state: 'unavailable',
      message: `driller's background service failed to start this surface: ${error.message}. Retry will restart it.`,
      at: new Date().toISOString(),
    });
  });

  // Each request connects a server of its own (`mcp-http.ts`), so the
  // listener has nothing to wait for. Binds strictly to the loopback
  // interface (Always: never `0.0.0.0`, never an externally-reachable
  // interface) — the explicit host argument is load bearing, not just
  // documentation; `http.Server#listen`'s default without it varies by
  // platform and can bind all interfaces.
  httpServer.listen(MCP_SERVER_PORT, '127.0.0.1', () => {
    console.log(`[mcp-server] Agent-Facing Query Surface listening on 127.0.0.1:${MCP_SERVER_PORT}`);
    postMcpServerStatus({
      type: 'graphService:mcpServerStatus',
      state: 'listening',
      port: MCP_SERVER_PORT,
      at: new Date().toISOString(),
    });
  });

  return async () => {
    await new Promise<void>((resolve) => {
      httpServer.close((error) => {
        if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
          console.error('[mcp-server] error while closing the HTTP listener:', error);
        }
        resolve();
      });
    });
  };
}
