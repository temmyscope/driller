/**
 * The driller-review skill (`skills/driller-review/SKILL.md`): an agent skill
 * that has a coding agent review its own committed change through driller's
 * Agent-Facing Query Surface, for listing on skill marketplaces.
 *
 * The skill is plain instructions, so nothing type-checks what it tells an
 * agent to call. These tests hold it to what driller really serves: a tool
 * renamed or dropped here, or the port moved, fails this file instead of
 * leaving every installed copy of the skill calling something that is not
 * there.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  MCP_SERVER_PORT,
  registerComputeDiffScopeTool,
  registerExpandBlastRadiusTool,
  registerGetCoverageSummaryTool,
  registerListEntryCandidatesTool,
  registerLookupNodeTool,
  registerTracePathTool,
} from './mcp-server';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL_DIR = path.join(APP_ROOT, 'skills', 'driller-review');
const skill = () => readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');

/** The tool names driller's agent surface registers, read off the real registration functions. */
function servedTools(): string[] {
  const names: string[] = [];
  const server = { registerTool: (name: string) => names.push(name) } as unknown as Parameters<typeof registerTracePathTool>[0];
  const none = () => undefined;
  registerTracePathTool(server);
  registerLookupNodeTool(server, none, (node) => node, none, none, () => {
    throw new Error('not called');
  });
  registerExpandBlastRadiusTool(server);
  registerListEntryCandidatesTool(server);
  registerGetCoverageSummaryTool(server);
  registerComputeDiffScopeTool(server);
  return names;
}

/** Every driller tool the skill tells an agent to call, as Claude Code names an MCP server's tools. */
const toolsNamed = (text: string) => [...new Set([...text.matchAll(/mcp__driller__([a-z_]+)/g)].map((m) => m[1] ?? ''))];

describe('the driller-review skill', () => {
  it('loads as a skill: front matter with its folder name and a description of when to use it', () => {
    const front = /^---\n([\s\S]*?)\n---\n/.exec(skill());
    const yaml = front?.[1];
    assert.ok(yaml !== undefined, 'SKILL.md opens with YAML front matter');
    assert.match(yaml, /^name: driller-review$/m);
    const description = /^description: (.+)$/m.exec(yaml)?.[1] ?? '';
    assert.ok(description.length >= 80, `a description an agent can decide by: "${description}"`);
  });

  it('tells the agent to call only tools driller actually serves', () => {
    const served = servedTools();
    const named = toolsNamed(skill());
    assert.ok(named.length >= 3, `the skill names driller's tools (found ${named.join(', ') || 'none'})`);
    assert.deepEqual(named.filter((tool) => !served.includes(tool)), [], 'no tool driller does not serve');
  });

  it('connects the agent to the port and path driller listens on, on localhost', () => {
    assert.ok(skill().includes(`http://127.0.0.1:${MCP_SERVER_PORT}/mcp`), `the setup names http://127.0.0.1:${MCP_SERVER_PORT}/mcp`);
  });
});
