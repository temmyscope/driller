/**
 * W-184: test-only stand-in for `codebase-memory-mcp`'s `query_graph`, over
 * a small in-memory graph. Nothing in the app imports it.
 *
 * It evaluates the parts of a query the Code Map's queries rely on, the way
 * the real engine does: the `MATCH` pattern's labels (pattern-position
 * alternation, `(n:A|B)`; an unlabelled variable matches any node) and
 * relationship types, and the `RETURN` items `v.prop AS x`, `type(r) AS x`
 * and `CASE WHEN v:L THEN 'K' … ELSE 'K' END AS x`. `WHERE` is not
 * evaluated: a test's graph holds only what its query would keep. Answers
 * come back as the engine's text table (`rows: N  (cols: …)`), an absent
 * property as `-`.
 */
import type { QueryGraphClient } from './mcp-client';

export interface FakeGraphNode {
  labels: string[];
  /** Backend properties: `qualified_name`, `name`, `file_path`, … */
  props: Record<string, string | number | boolean>;
}

export interface FakeGraphEdge {
  type: string;
  source: string;
  target: string;
  props?: Record<string, string | number | boolean>;
}

export interface FakeGraph {
  nodes: FakeGraphNode[];
  edges: FakeGraphEdge[];
}

type Binding = Record<string, { node?: FakeGraphNode; edge?: FakeGraphEdge }>;

const NODE_PATTERN = /^\(\s*(\w+)\s*(?::([\w|]+))?\s*\)$/;

function parseNodePattern(text: string): { name: string; labels: string[] | null } {
  const match = NODE_PATTERN.exec(text.trim());
  if (match === null) {
    throw new Error(`fake-cbm-graph: unsupported node pattern ${text}`);
  }
  return { name: match[1]!, labels: match[2] === undefined ? null : match[2].split('|') };
}

const hasLabel = (node: FakeGraphNode, labels: string[] | null): boolean =>
  labels === null || labels.some((label) => node.labels.includes(label));

function matchBindings(graph: FakeGraph, pattern: string): Binding[] {
  const edgeMatch = /^(\([^)]*\))-\[\s*(\w*)\s*:([\w|]+)\s*\]->(\([^)]*\))$/.exec(pattern.trim());
  if (edgeMatch === null) {
    const { name, labels } = parseNodePattern(pattern);
    return graph.nodes.filter((node) => hasLabel(node, labels)).map((node) => ({ [name]: { node } }));
  }
  const from = parseNodePattern(edgeMatch[1]!);
  const relName = edgeMatch[2]!;
  const types = edgeMatch[3]!.split('|');
  const to = parseNodePattern(edgeMatch[4]!);
  const byId = new Map(graph.nodes.map((node) => [String(node.props.qualified_name), node]));
  const bindings: Binding[] = [];
  for (const edge of graph.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!types.includes(edge.type) || source === undefined || target === undefined) {
      continue;
    }
    if (hasLabel(source, from.labels) && hasLabel(target, to.labels)) {
      bindings.push({ [from.name]: { node: source }, [to.name]: { node: target }, ...(relName ? { [relName]: { edge } } : {}) });
    }
  }
  return bindings;
}

/** Splits a RETURN list on top-level commas (none of our items nest commas). */
function returnItems(query: string): { expr: string; alias: string }[] {
  const at = query.indexOf(' RETURN ');
  if (at < 0) {
    throw new Error(`fake-cbm-graph: no RETURN in ${query}`);
  }
  return query
    .slice(at + ' RETURN '.length)
    .split(/,\s*/)
    .map((item) => {
      const match = /^(.*) AS (\w+)$/s.exec(item.trim());
      if (match === null) {
        throw new Error(`fake-cbm-graph: unsupported RETURN item ${item}`);
      }
      return { expr: match[1]!.trim(), alias: match[2]! };
    });
}

function evaluate(expr: string, binding: Binding): string {
  const caseMatch = /^CASE (.*) ELSE '(\w+)' END$/s.exec(expr);
  if (caseMatch !== null) {
    for (const when of caseMatch[1]!.matchAll(/WHEN (\w+):(\w+) THEN '(\w+)'/g)) {
      if (binding[when[1]!]?.node?.labels.includes(when[2]!) === true) {
        return when[3]!;
      }
    }
    return caseMatch[2]!;
  }
  const typeMatch = /^type\((\w+)\)$/.exec(expr);
  if (typeMatch !== null) {
    return binding[typeMatch[1]!]?.edge?.type ?? '-';
  }
  const propMatch = /^(\w+)\.(\w+)$/.exec(expr);
  if (propMatch === null) {
    throw new Error(`fake-cbm-graph: unsupported RETURN expression ${expr}`);
  }
  const bound = binding[propMatch[1]!];
  const value = bound?.node?.props[propMatch[2]!] ?? bound?.edge?.props?.[propMatch[2]!];
  return value === undefined ? '-' : JSON.stringify(String(value));
}

/** The text `query_graph` answers `query` with over `graph`. */
export function answerQuery(graph: FakeGraph, query: string): string {
  const match = /^MATCH (.+?)(?: WHERE .*?)? RETURN /s.exec(query);
  if (match === null) {
    throw new Error(`fake-cbm-graph: unsupported query ${query}`);
  }
  const items = returnItems(query);
  const rows = matchBindings(graph, match[1]!).map((binding) => items.map(({ expr }) => evaluate(expr, binding)).join(' '));
  return `rows: ${rows.length}  (cols: ${items.map(({ alias }) => alias).join(' ')})\n${rows
    .map((row) => `  ${row}\n`)
    .join('')}total: ${rows.length}\n`;
}

/**
 * A `query_graph` client over `graph`. `fail(query)` returning true makes
 * that call report `isError`, as the engine does for a query it rejects.
 */
export function fakeCbmClient(graph: FakeGraph, fail: (query: string) => boolean = () => false): QueryGraphClient {
  return {
    callTool: async ({ arguments: args }: { arguments?: Record<string, unknown> }) => {
      const query = String(args?.query);
      if (fail(query)) {
        return { isError: true, content: [{ type: 'text', text: 'query rejected' }] };
      }
      return { content: [{ type: 'text', text: answerQuery(graph, query) }] };
    },
  } as unknown as QueryGraphClient;
}
