/**
 * W-125: `get_coverage_summary` answers from a cache filled when an index
 * finishes. It must say what the backend reported for this index — never a
 * previous index's summary — and say plainly when there is none.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`).
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { FIXTURE_GAP_PATHS } from './scoped-code-map-fixture';
import { index, makeFixtureProject, removeHarnessTempDirs, send, startIndexTs, waitFor } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
const harness = globalThis as {
  __harnessNoCoverage?: boolean;
  __harnessIndexGate?: Promise<void>;
  __harnessIndexCalls?: { repoPath: string }[];
};
let indexModule: typeof import('./index') | undefined;
let mcp: typeof import('./mcp-server') | undefined;

after(async () => {
  harness.__harnessNoCoverage = undefined;
  harness.__harnessIndexGate = undefined;
  await removeHarnessTempDirs();
});

before(async () => {
  indexModule = await startIndexTs(PROJECT);
  mcp = await import('./mcp-server');
});

describe('W-125: the coverage summary an agent gets', () => {
  it('after an index, it is what the backend reported for it: every skipped and partly parsed file', () => {
    assert.deepEqual(indexModule!.getCoverageSummaryResult(PROJECT), {
      status: 'ok',
      coverage: {
        skippedCount: 0,
        parsePartialCount: FIXTURE_GAP_PATHS.length,
        gapPaths: FIXTURE_GAP_PATHS.map((path) => ({ path, reason: 'parse-partial' })),
      },
    });
  });

  it('while a new index runs, the last one’s summary is not served as if it were current', async () => {
    let release = (): void => {};
    harness.__harnessIndexGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = harness.__harnessIndexCalls?.length ?? 0;
    send({ type: 'graphService:index', path: PROJECT, activeBackend: 'local' });
    await waitFor(() => harness.__harnessIndexCalls?.slice(calls).find((call) => call.repoPath === PROJECT), 'the backend call');
    assert.deepEqual(indexModule!.getCoverageSummaryResult(PROJECT), { status: 'unavailable' });
    harness.__harnessIndexGate = undefined;
    release();
    await waitFor(() => (indexModule!.getCoverageSummaryResult(PROJECT).status === 'ok' ? true : undefined), 'the new summary');
    assert.equal(indexModule!.getCoverageSummaryResult(PROJECT).status, 'ok');
  });

  it('an index whose coverage follow-up failed answers unavailable, not an error and not an empty summary', async () => {
    harness.__harnessNoCoverage = true;
    await index(PROJECT);
    assert.deepEqual(indexModule!.getCoverageSummaryResult(PROJECT), { status: 'unavailable' });
    harness.__harnessNoCoverage = undefined;
  });
});

type ToolHandler = (args: { projectPath: string; offset?: number }) => Promise<{ content: { text: string }[] }>;

/** The `get_coverage_summary` tool as registered: its handler, called the way an agent calls it. */
function coverageTool(): ToolHandler {
  let handler: ToolHandler | undefined;
  mcp!.registerGetCoverageSummaryTool({
    registerTool: ((_name: string, _config: unknown, registered: ToolHandler) => {
      handler = registered;
    }) as never,
  });
  assert.ok(handler);
  return handler;
}

/** A monorepo index where a vendored tree went unparsed: 1,234 gap files. */
function bigGapSummary() {
  const gapPaths = Array.from({ length: 1_234 }, (_, i) => ({ path: `vendor/lib-${String(i).padStart(4, '0')}.js`, kind: 'skipped' as const }));
  return { status: 'ok' as const, coverage: { skippedCount: gapPaths.length, parsePartialCount: 0, gapPaths } };
}

/**
 * W-069: the tool returned every gap file in one reply, however many there
 * were. It now returns them a page at a time, saying how many there are and
 * where the next page starts.
 */
describe('W-069: an agent reads the gap files a page at a time', () => {
  it('a small summary comes back whole, with nothing added — what it was before', async () => {
    const reply = JSON.parse((await coverageTool()({ projectPath: PROJECT })).content[0]!.text);
    assert.deepEqual(reply, indexModule!.getCoverageSummaryResult(PROJECT));
  });

  it('a large one: the first page, the total, and where the next page starts; the counts are untouched', () => {
    const page = mcp!.toAgentCoverageSummaryResult(bigGapSummary(), 0);
    assert.equal(page.status, 'ok');
    if (page.status !== 'ok') return;
    assert.equal(page.coverage.gapPaths.length, mcp!.AGENT_GAP_PATHS_PAGE_MAX);
    assert.equal(page.coverage.gapPaths[0]!.path, 'vendor/lib-0000.js');
    assert.equal(page.coverage.skippedCount, 1_234, 'the counts still describe the whole index');
    assert.equal(page.gapPathsTotal, 1_234);
    assert.equal(page.nextOffset, mcp!.AGENT_GAP_PATHS_PAGE_MAX);
  });

  it('following nextOffset reads every gap file exactly once, and the last page has no nextOffset', () => {
    const seen: string[] = [];
    let offset: number | undefined = 0;
    let pages = 0;
    while (offset !== undefined) {
      const page = mcp!.toAgentCoverageSummaryResult(bigGapSummary(), offset);
      assert.equal(page.status, 'ok');
      if (page.status !== 'ok') return;
      seen.push(...page.coverage.gapPaths.map((gap) => gap.path));
      offset = page.nextOffset;
      pages += 1;
    }
    assert.equal(pages, Math.ceil(1_234 / mcp!.AGENT_GAP_PATHS_PAGE_MAX));
    assert.deepEqual(seen, bigGapSummary().coverage.gapPaths.map((gap) => gap.path));
  });

  it('an offset past the end: no gap files, and the total says why', () => {
    const page = mcp!.toAgentCoverageSummaryResult(bigGapSummary(), 5_000);
    assert.equal(page.status, 'ok');
    if (page.status !== 'ok') return;
    assert.deepEqual(page.coverage.gapPaths, []);
    assert.equal(page.gapPathsTotal, 1_234);
    assert.equal(page.nextOffset, undefined);
  });

  it('unavailable and error results pass through unchanged', () => {
    assert.deepEqual(mcp!.toAgentCoverageSummaryResult({ status: 'unavailable' }, 0), { status: 'unavailable' });
    const error = { status: 'error' as const, message: 'The requested project is not the currently active project.' };
    assert.deepEqual(mcp!.toAgentCoverageSummaryResult(error, 0), error);
  });
});

type StructuredReply = { content: { type: string; text: string }[]; structuredContent?: unknown };

/**
 * W-071: every tool answered with one text block holding a JSON string, so an
 * MCP client had to parse the string itself. Each reply now also carries the
 * same result as `structuredContent` — the field MCP clients read structured
 * results from — with the text block kept for clients that read only text.
 */
describe('W-071: a tool reply carries its result as structured content too', () => {
  it('lookup_node: the Node as an object, identical to the text block', async () => {
    let handler: ((args: { nodeId: string }) => Promise<StructuredReply>) | undefined;
    const node = {
      id: 'api/server.ts::handleRequest',
      name: 'handleRequest',
      file: 'api/server.ts',
      startLine: 4,
      endLine: 20,
      kind: 'Function' as const,
      summaryStatus: 'ready' as const,
      summary: 'Routes an incoming request to its handler.',
      riskSignals: [],
    };
    mcp!.registerLookupNodeTool(
      {
        registerTool: ((_name: string, _config: unknown, registered: typeof handler) => {
          handler = registered;
        }) as never,
      },
      () => [node],
      (cached) => cached,
      () => [],
      () => [],
      () => assert.fail('no section was asked for'),
    );
    const reply = await handler!({ nodeId: node.id });
    assert.deepEqual(reply.structuredContent, JSON.parse(reply.content[0]!.text));
    assert.equal((reply.structuredContent as { node?: { summary?: string } }).node?.summary, 'Routes an incoming request to its handler.');
  });

  it('get_coverage_summary: the same, for a project-scoped tool', async () => {
    const reply = (await coverageTool()({ projectPath: PROJECT })) as StructuredReply;
    assert.deepEqual(reply.structuredContent, indexModule!.getCoverageSummaryResult(PROJECT));
    assert.equal(reply.content[0]!.type, 'text', 'the text block stays for clients that read only text');
  });
});
