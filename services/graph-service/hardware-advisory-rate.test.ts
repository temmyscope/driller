/**
 * W-121: when a run of local summaries suggests the machine cannot run the
 * model well, driller shows a hardware advisory once. The rule is a rate,
 * never one fluke: at least 5 Nodes attempted, at least 30% of them empty or
 * timed out. An unreadable file says nothing about the hardware and does not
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

type Outcome = { kind: 'success'; text: string } | { kind: 'degenerate'; reason: 'empty' | 'timeout' } | { kind: 'unreadable' };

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
    summarize: async (n: CodeMapNode) => byId.get(n.id)! as never,
    onHardwareAdvisory: () => {
      fired += 1;
    },
    isSuperseded: () => superseded,
  });
  return fired;
}

describe('W-121: the hardware advisory fires on a rate, once', () => {
  it('two timeouts and an empty reply among the first five is a struggling machine', async () => {
    assert.equal(await advisoriesFor([OK, SLOW, OK, EMPTY, SLOW]), 1);
  });

  it('one slow summary among ten good ones is a fluke, not the machine', async () => {
    assert.equal(await advisoriesFor([OK, OK, SLOW, OK, OK, OK, OK, OK, OK, OK]), 0);
  });

  it('four failures out of four is too few to judge', async () => {
    assert.equal(await advisoriesFor([SLOW, SLOW, EMPTY, EMPTY]), 0);
  });

  it('it fires once per run, however many more fail after it', async () => {
    assert.equal(await advisoriesFor(Array.from({ length: 12 }, () => SLOW)), 1);
  });

  it('unreadable files are not attempts: five of them and two timeouts is still too few to judge', async () => {
    assert.equal(await advisoriesFor([GONE, GONE, GONE, GONE, GONE, SLOW, SLOW]), 0);
  });

  it('a run superseded before it ends never fires it', async () => {
    assert.equal(await advisoriesFor(Array.from({ length: 6 }, () => SLOW), true), 0);
  });
});
