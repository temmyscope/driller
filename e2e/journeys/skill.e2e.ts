/**
 * The driller-review skill (backlog item **W-181**,
 * `skills/driller-review/SKILL.md`), run against the real app: an agent
 * following it, step by step, over driller's Agent-Facing Query Surface on
 * 127.0.0.1:39217.
 *
 * On the scratch repo (path-trace-basic on `main`, then a `review` branch
 * whose one commit edits `handleRequest`), the skill's calls must give what
 * its brief is built from: the one changed function, a coverage summary,
 * the blast radius (serviceA and serviceB at distance 1, repository at 2),
 * the changed function's own record, and a route to what it reaches. Every
 * tool the skill names must be one the running server lists.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createScratchDiffFixture, SCRATCH_BASE_REF } from '../fixtureProject';
import { MCP_SERVER_PORT } from '../harness';
import type { Journey } from '../journey';
import { landingStep, mapShowsStep, openProjectStep } from './common';

const SKILL = fileURLToPath(new URL('../../skills/driller-review/SKILL.md', import.meta.url));
const ENDPOINT = `http://127.0.0.1:${MCP_SERVER_PORT}/mcp`;

const state = { projectPath: '', changedId: '' };

/** One JSON-RPC request to driller's MCP endpoint, as an agent's MCP client sends it; the reply's `result`. */
async function rpc(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await response.text();
  // A JSON body, or one server-sent event carrying it.
  const json = text.trimStart().startsWith('{') ? text : (/^data: (.*)$/m.exec(text)?.[1] ?? '');
  const reply = JSON.parse(json) as { result?: Record<string, unknown>; error?: unknown };
  if (reply.result === undefined) throw new Error(`${method}: no result (HTTP ${response.status}): ${text.slice(0, 300)}`);
  return reply.result;
}

/** A tool call's answer, the JSON driller puts in its first text content. */
export async function callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await rpc('tools/call', { name, arguments: args });
  const first = (result.content as { type: string; text: string }[] | undefined)?.[0];
  if (first?.type !== 'text') throw new Error(`${name}: no text content`);
  return JSON.parse(first.text) as Record<string, unknown>;
}

function expectStatus(name: string, answer: Record<string, unknown>, status: string): void {
  if (answer.status !== status) throw new Error(`${name}: status ${String(answer.status)}, expected ${status}: ${JSON.stringify(answer).slice(0, 300)}`);
}

/** The id among `ids` whose last segment is the function `name`. */
function idNamed(ids: readonly string[], name: string): string | undefined {
  return ids.find((id) => id === name || id.endsWith(`.${name}`) || id.endsWith(`::${name}`) || id.endsWith(`/${name}`));
}

export const skill: Journey = {
  id: 'skill',
  rows: ['W-181'],
  title: "an agent following the driller-review skill gets its brief's facts from the live app",
  prepare: (env) => {
    state.projectPath = createScratchDiffFixture(env.fixtureSource);
    state.changedId = '';
    return { projectPath: state.projectPath };
  },
  steps: [
    landingStep,
    openProjectStep,
    mapShowsStep('handleRequest'),
    {
      name: 'The running server lists every tool the skill names',
      run: async () => {
        const named = [...new Set([...readFileSync(SKILL, 'utf8').matchAll(/mcp__driller__([a-z_]+)/g)].map((m) => m[1] ?? ''))];
        const listed = ((await rpc('tools/list', {})).tools as { name: string }[]).map((tool) => tool.name);
        const missing = named.filter((tool) => !listed.includes(tool));
        if (named.length < 3 || missing.length > 0) throw new Error(`skill names ${named.join(', ')}; server lists ${listed.join(', ')}`);
      },
    },
    {
      name: `1. compute_diff_scope against ${SCRATCH_BASE_REF}: the one changed function, handleRequest`,
      run: async () => {
        const answer = await callTool('compute_diff_scope', { projectPath: state.projectPath, baseRef: SCRATCH_BASE_REF });
        expectStatus('compute_diff_scope', answer, 'resolved');
        const nodeIds = answer.nodeIds as string[];
        const changed = idNamed(nodeIds, 'handleRequest');
        if (changed === undefined || nodeIds.length !== 1) throw new Error(`changed: ${nodeIds.join(', ')}`);
        state.changedId = changed;
      },
    },
    {
      name: '2. get_coverage_summary: a coverage summary to name blind spots from',
      run: async () => expectStatus('get_coverage_summary', await callTool('get_coverage_summary', { projectPath: state.projectPath }), 'ok'),
    },
    {
      name: '3. expand_blast_radius: serviceA and serviceB at distance 1, repository at 2',
      run: async () => {
        const answer = await callTool('expand_blast_radius', { projectPath: state.projectPath, nodeIds: [state.changedId] });
        expectStatus('expand_blast_radius', answer, 'resolved');
        const hops = answer.hopDistances as Record<string, number>;
        const at = (name: string) => {
          const id = idNamed(Object.keys(hops), name);
          return id === undefined ? undefined : hops[id];
        };
        const got = { serviceA: at('serviceA'), serviceB: at('serviceB'), repository: at('repository') };
        if (got.serviceA !== 1 || got.serviceB !== 1 || got.repository !== 2) throw new Error(`distances ${JSON.stringify(hops)}`);
      },
    },
    {
      name: "4. lookup_node handleRequest: its record, with the risk signals and tests the brief reads",
      run: async () => {
        const answer = await callTool('lookup_node', { nodeId: state.changedId });
        expectStatus('lookup_node', answer, 'ok');
        const node = answer.node as { name?: string; file?: string; startLine?: number; summaryStatus?: string; riskSignals?: unknown[] };
        if (node.name !== 'handleRequest' || typeof node.file !== 'string' || typeof node.startLine !== 'number') {
          throw new Error(`node ${JSON.stringify(node).slice(0, 300)}`);
        }
        if (!Array.isArray(node.riskSignals) || typeof node.summaryStatus !== 'string') throw new Error('no riskSignals or summaryStatus');
      },
    },
    {
      name: '5. list_entry_candidates, then trace_path from handleRequest to repository: the route',
      run: async () => {
        expectStatus('list_entry_candidates', await callTool('list_entry_candidates', { projectPath: state.projectPath }), 'found');
        const answer = await callTool('trace_path', { projectPath: state.projectPath, query: state.changedId, to: 'repository' });
        expectStatus('trace_path', answer, 'found');
        const route = answer.path as string[];
        if (route[0] !== state.changedId || idNamed(route, 'repository') === undefined) throw new Error(`route ${route.join(' → ')}`);
      },
    },
  ],
};
