/**
 * W-148 (founder decision 2026-11-20): the Code Map as a Markdown file an
 * engineer can commit beside the code.
 *
 * Built to be tracked in git, so the same map always gives the same text:
 * files in path order, Nodes by line, callers and callees by name, each
 * call listed once, and no timestamp — a diff of two exports shows only
 * what changed in the code or its summaries. Calls are the map's `CALLS`
 * edges between its Nodes; other edge kinds are not listed. Pure, so it is
 * tested on its own (`map-markdown.test.ts`).
 */
import type { CodeMapEdge, CodeMapNode } from '@driller/ipc-contracts';

export interface CodeMapMarkdownInput {
  /** The project's folder name, for the title. */
  projectName: string;
  nodes: readonly CodeMapNode[];
  edges: readonly CodeMapEdge[];
}

/** A Markdown code span that survives a backtick in the name (CommonMark: a longer fence, padded). */
function code(text: string): string {
  return text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function summaryText(node: CodeMapNode): string {
  switch (node.summaryStatus) {
    case 'ready':
      return `${(node.summary ?? '').trim()}${node.stale === true ? ' *(may be stale)*' : ''}`;
    case 'coverage-gap':
      return '*Not summarized: this file was only partly indexed.*';
    case 'third-party':
      return '*Third-party implementation: not summarized.*';
    default:
      return '*No summary yet.*';
  }
}

const byFileThenLine = (a: CodeMapNode, b: CodeMapNode) =>
  a.file.localeCompare(b.file) || a.startLine - b.startLine || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export function codeMapMarkdown({ projectName, nodes, edges }: CodeMapMarkdownInput): string {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const callees = new Map<string, Set<string>>();
  const callers = new Map<string, Set<string>>();
  const pairs = new Set<string>();
  for (const edge of edges) {
    if (edge.kind !== 'CALLS' || !byId.has(edge.source) || !byId.has(edge.target) || edge.source === edge.target) continue;
    pairs.add(JSON.stringify([edge.source, edge.target]));
    (callees.get(edge.source) ?? callees.set(edge.source, new Set()).get(edge.source)!).add(edge.target);
    (callers.get(edge.target) ?? callers.set(edge.target, new Set()).get(edge.target)!).add(edge.source);
  }

  const sorted = [...nodes].sort(byFileThenLine);
  const files = [...new Set(sorted.map((node) => node.file))];
  const lines = [
    `# Code Map: ${projectName}`,
    '',
    `Exported by driller from its index of this repository: ${count(nodes.length, 'Node', 'Nodes')} in ${count(files.length, 'file', 'files')}, ${count(pairs.size, 'call', 'calls')} between them. Each summary is one line written by a model; one marked "may be stale" was written before its code last changed.`,
  ];

  /** Other Nodes by name, each with its file when it is not `from`'s. */
  const list = (ids: Set<string> | undefined, from: CodeMapNode): string | undefined => {
    if (ids === undefined || ids.size === 0) return undefined;
    return [...ids]
      .map((id) => byId.get(id)!)
      .sort((a, b) => a.name.localeCompare(b.name) || byFileThenLine(a, b))
      .map((other) => (other.file === from.file ? code(other.name) : `${code(other.name)} (${other.file})`))
      .join(', ');
  };

  for (const file of files) {
    lines.push('', `## ${file}`, '');
    for (const node of sorted.filter((candidate) => candidate.file === file)) {
      lines.push(`- **${code(node.name)}** (${node.kind}, lines ${node.startLine}–${node.endLine}): ${summaryText(node)}`);
      const out = list(callees.get(node.id), node);
      if (out !== undefined) lines.push(`  - Calls: ${out}`);
      const into = list(callers.get(node.id), node);
      if (into !== undefined) lines.push(`  - Called by: ${into}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
