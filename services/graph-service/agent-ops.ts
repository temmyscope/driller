/**
 * W-074: the Graph Service operations the Agent-Facing Query Surface calls,
 * handed over by `index.ts` when it starts.
 *
 * `mcp-server.ts` used to import them from `index.ts` directly, and
 * `index.ts` imports `mcp-server.ts` to start it: an import cycle through a
 * module that starts the Graph Service as it loads. So importing the agent
 * surface on its own started the service (and failed on its own
 * half-initialized module). Now `index.ts` provides the five operations here
 * and `mcp-server.ts` reads them at call time; this module does nothing when
 * imported.
 *
 * Still defined once (AD-13): these are `index.ts`'s own functions, the ones
 * its IPC handlers call, never a second copy.
 */
import type {
  BlastRadiusExpansionResult,
  CoverageSummaryResult,
  DiffScopeResult,
  EntryCandidatesResult,
  PathTraceResult,
} from '@driller/graph-contracts';

export interface AgentOps {
  computePathTraceResult(projectPath: string, query: string, section?: string, target?: string): Promise<PathTraceResult>;
  computeBlastRadiusExpansionResult(projectPath: string, nodeIds: string[], section?: string): BlastRadiusExpansionResult;
  computeEntryCandidatesResult(projectPath: string, section?: string): EntryCandidatesResult;
  computeDiffScopeResult(projectPath: string, baseRef: string | undefined, section?: string): Promise<DiffScopeResult>;
  getCoverageSummaryResult(projectPath: string): CoverageSummaryResult;
}

let provided: AgentOps | undefined;

/** Called once by `index.ts`, before it starts the MCP server. */
export function provideAgentOps(ops: AgentOps): void {
  provided = ops;
}

/** The operations `index.ts` provided. A tool can only be called once the server is up, which `index.ts` starts after providing them. */
export function agentOps(): AgentOps {
  if (provided === undefined) {
    throw new Error('The Graph Service has not provided its operations to the agent surface.');
  }
  return provided;
}
