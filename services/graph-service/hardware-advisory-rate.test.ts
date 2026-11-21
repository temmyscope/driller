/**
 * W-121: when a run of local summaries suggests the machine cannot run the
 * model well, driller shows a hardware advisory once. The rule is a rate,
 * never one fluke: at least 10 Nodes attempted (W-041: 5 was too small a
 * sample — 2 slow summaries could trip it), at least 30% of them empty, timed
 * out, or failing outright (W-040: a model call that throws counts too). An unreadable file says nothing about the hardware and does not
 * count; a superseded run says nothing either.
 *
 * Driven through `generateSummaries` with a scripted summarize step.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import type { CodeMapNode } from '@driller/ipc-contracts';

type Outcome = { kind: 'success'; text: string } | { kind: 'degenerate'; reason: 'empty' | 'timeout' } | { kind: 'unreadable' } | 'throws';

const project = mkdtempSync(path.join(os.tmpdir(), 'driller-advisory-'));
after(() => rmSync(project, { recursive: true, force: true }));

// Each run's Nodes are its own: a summary one run saves would make the next run skip that Node.
let run = 0;
const node = (i: number): CodeMapNode =>
  ({ id: `p.run${run}.f${i}`, name: `f${i}`, file: `src/run${run}/f${i}.ts`, startLine: 1, endLine: 2, kind: 'Function', summaryStatus: 'pending', riskSignals: [] }) as unknown as CodeMapNode;

const SLOW: Outcome = { kind: 'degenerate', reason: 'timeout' };
const EMPTY: Outcome = { kind: 'degenerate', reason: 'empty' };
const GONE: Outcome = { kind: 'unreadable' };
const OK: Outcome = { kind: 'success', text: 'Saves an order.' };
/** W-040: the model call itself throws (a native crash, an out-of-memory). */
const CRASH = 'throws' as const;

/** Runs one generation over Nodes whose summaries come back as `outcomes`, in order; how many advisories fired. */
async function advisoriesFor(outcomes: readonly Outcome[], superseded = false): Promise<number> {
  const { generateSummaries } = await import('./summary-generator');
  let fired = 0;
  run += 1;
  const nodes = outcomes.map((_, i) => node(i));
  const byId = new Map(nodes.map((n, i) => [n.id, outcomes[i]!]));
  await generateSummaries({
    projectRoot: project,
    nodes,
    coverageGapFiles: new Set<string>(),
    modelName: 'test-model',
    onProgress: () => {},
    summarize: async (n: CodeMapNode) => {
      const outcome = byId.get(n.id)!;
      if (outcome === 'throws') throw new Error('llama context crashed');
      return outcome as never;
    },
    onHardwareAdvisory: () => {
      fired += 1;
    },
    isSuperseded: () => superseded,
  });
  return fired;
}

describe('W-121: the hardware advisory fires on a rate, once', () => {
  it('three bad results among the first ten is a struggling machine', async () => {
    assert.equal(await advisoriesFor([OK, SLOW, OK, EMPTY, OK, OK, SLOW, OK, OK, OK]), 1);
  });

  it('W-041: two bad results among the first five is no longer enough to judge a machine by', async () => {
    assert.equal(await advisoriesFor([OK, SLOW, OK, EMPTY, OK]), 0);
  });

  it('W-040: a model call that throws counts as a bad result', async () => {
    assert.equal(await advisoriesFor([OK, CRASH, OK, CRASH, OK, OK, CRASH, OK, OK, OK]), 1);
  });

  it('two slow summaries among ten is a fluke, not the machine', async () => {
    assert.equal(await advisoriesFor([OK, OK, SLOW, OK, OK, OK, OK, SLOW, OK, OK]), 0);
  });

  it('nine failures out of nine is still too few to judge', async () => {
    assert.equal(await advisoriesFor(Array.from({ length: 9 }, () => SLOW)), 0);
  });

  it('it fires once per run, however many more fail after it', async () => {
    assert.equal(await advisoriesFor(Array.from({ length: 12 }, () => SLOW)), 1);
  });

  it('unreadable files are not attempts: eight of them and four timeouts is still too few to judge', async () => {
    assert.equal(await advisoriesFor([GONE, GONE, GONE, GONE, GONE, GONE, GONE, GONE, SLOW, SLOW, SLOW, SLOW]), 0);
  });

  it('a run superseded before it ends never fires it', async () => {
    assert.equal(await advisoriesFor(Array.from({ length: 12 }, () => SLOW), true), 0);
  });
});
