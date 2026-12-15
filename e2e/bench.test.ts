/**
 * W-155: the benchmark's measuring parts. Each test feeds what a real run
 * records (status messages as the page saw them, `window.driller` call
 * timings, a cloned repository on disk) and checks the number that comes out.
 * No app is started.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import {
  BENCH_METRICS,
  editForWarmIndex,
  formatBenchTable,
  judge,
  measureOpen,
  repoScale,
  summarize,
  type BenchResults,
  type RecordedStatus,
} from './bench';
import { commitAll } from './fixtureProject';
import { makeTempDir, removeTempDirs, TEMP_PREFIXES } from './harness';

const shortHead = (cwd: string) => spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8' }).stdout.trim();
const made: string[] = [];
after(() => removeTempDirs(made));

const PROJECT = '/private/var/folders/x/driller-e2e-fixture-abc';
const OPENED_AT = 1_000_000;

/** What the page records for one open of `PROJECT`: indexing at +120 ms, indexed at +9.5 s (the app timed 9,310 ms). */
const coldOpen = (): RecordedStatus[] => [
  { at: OPENED_AT + 120, state: 'indexing', path: PROJECT },
  { at: OPENED_AT + 9_500, state: 'indexed', path: PROJECT, elapsedMs: 9_310, nodes: 5_501, edges: 27_931 },
];

describe('measureOpen', () => {
  it('reads progress, the index time the app itself reported, and the Code Map round trip after it', () => {
    const measured = measureOpen({
      openedAt: OPENED_AT,
      projectPath: PROJECT,
      statuses: coldOpen(),
      codeMapCalls: [{ at: OPENED_AT + 9_530, settledAt: OPENED_AT + 10_270 }],
      mapShownAt: OPENED_AT + 10_900,
    });
    assert.deepEqual(measured, {
      progressVisibleMs: 120,
      indexMs: 9_310,
      indexWallMs: 9_500,
      nodes: 5_501,
      edges: 27_931,
      mapFetchMs: 740,
      openToMapMs: 10_900,
    });
  });

  it('ignores what came before the open: an earlier index, and the fetch that followed it', () => {
    const earlier: RecordedStatus[] = [
      { at: OPENED_AT - 30_000, state: 'indexing', path: PROJECT },
      { at: OPENED_AT - 20_000, state: 'indexed', path: PROJECT, elapsedMs: 10_000, nodes: 5_400, edges: 27_000 },
    ];
    const measured = measureOpen({
      openedAt: OPENED_AT,
      projectPath: PROJECT,
      statuses: [...earlier, ...coldOpen()],
      codeMapCalls: [
        { at: OPENED_AT - 19_900, settledAt: OPENED_AT - 19_000 },
        { at: OPENED_AT + 9_530, settledAt: OPENED_AT + 9_800 },
      ],
    });
    assert.equal(measured.indexMs, 9_310);
    assert.equal(measured.mapFetchMs, 270);
    assert.equal(measured.openToMapMs, undefined);
  });

  it('ignores a superseded project’s late `indexed`, which would otherwise read as a fast index', () => {
    const measured = measureOpen({
      openedAt: OPENED_AT,
      projectPath: PROJECT,
      statuses: [
        { at: OPENED_AT + 50, state: 'indexed', path: '/tmp/previous-project', elapsedMs: 400, nodes: 12, edges: 9 },
        ...coldOpen(),
      ],
      codeMapCalls: [{ at: OPENED_AT + 9_530, settledAt: OPENED_AT + 9_800 }],
    });
    assert.equal(measured.indexMs, 9_310);
    assert.equal(measured.nodes, 5_501);
  });

  it('matches the project path across separators and letter case on Windows', () => {
    const measured = measureOpen({
      openedAt: OPENED_AT,
      projectPath: 'C:\\Users\\runner\\AppData\\Local\\Temp\\driller-e2e-fixture-abc',
      statuses: [
        { at: OPENED_AT + 300, state: 'indexing', path: 'c:\\users\\runner\\appdata\\local\\temp\\driller-e2e-fixture-abc' },
        { at: OPENED_AT + 4_000, state: 'indexed', path: 'C:/Users/runner/AppData/Local/Temp/driller-e2e-fixture-abc/', elapsedMs: 3_900, nodes: 10, edges: 4 },
      ],
      codeMapCalls: [{ at: OPENED_AT + 4_010, settledAt: OPENED_AT + 4_100 }],
      platform: 'win32',
    });
    assert.equal(measured.progressVisibleMs, 300);
    assert.equal(measured.indexMs, 3_900);
  });

  it('fails with the app’s own message when the index errors, rather than timing the error', () => {
    assert.throws(
      () =>
        measureOpen({
          openedAt: OPENED_AT,
          projectPath: PROJECT,
          statuses: [
            { at: OPENED_AT + 100, state: 'indexing', path: PROJECT },
            { at: OPENED_AT + 2_000, state: 'error', message: 'Pipeline failed' },
          ],
          codeMapCalls: [],
        }),
      /the index failed: Pipeline failed/,
    );
  });

  it('fails when no index started, or none finished, or no Code Map fetch settled after it', () => {
    const base = { openedAt: OPENED_AT, projectPath: PROJECT };
    assert.throws(() => measureOpen({ ...base, statuses: [], codeMapCalls: [] }), /no "indexing" status/);
    assert.throws(() => measureOpen({ ...base, statuses: coldOpen().slice(0, 1), codeMapCalls: [] }), /no "indexed" status/);
    assert.throws(
      () => measureOpen({ ...base, statuses: coldOpen(), codeMapCalls: [{ at: OPENED_AT + 9_530 }] }),
      /no Code Map fetch settled after the index/,
    );
  });
});

describe('summarize', () => {
  it('gives count, min, median and max; an even count’s median is the mean of the middle two', () => {
    assert.deepEqual(summarize([9_000, 3_000, 5_000]), { n: 3, min: 3_000, median: 5_000, max: 9_000 });
    assert.deepEqual(summarize([4, 1, 3, 2]), { n: 4, min: 1, median: 2.5, max: 4 });
  });

  it('has nothing to say about no samples', () => {
    assert.equal(summarize([]), undefined);
  });
});

describe('judge', () => {
  const metric = (id: string) => BENCH_METRICS.find((m) => m.id === id)!;

  it('holds a budget to the worst sample, not the median', () => {
    assert.equal(judge(metric('warmIndex'), summarize([1_200, 1_300, 10_100])!), 'over');
    assert.equal(judge(metric('warmIndex'), summarize([1_200, 1_300, 10_000])!), 'within');
  });

  it('says so when AD-15 sets no budget for the metric', () => {
    assert.equal(judge(metric('startup'), summarize([2_000])!), 'no budget');
  });

  it('carries AD-15’s budgets: progress 5 s, initial index 3 min, incremental re-index 10 s (revised 2026-12-05, then 2026-12-15)', () => {
    const budgets = Object.fromEntries(BENCH_METRICS.map((m) => [m.id, m.budgetMs]));
    assert.equal(budgets.progressVisible, 5_000);
    assert.equal(budgets.coldIndex, 180_000);
    assert.equal(budgets.warmIndex, 10_000);
    assert.equal(budgets.startup, undefined);
    assert.equal(budgets.mapFetch, undefined);
  });
});

describe('formatBenchTable', () => {
  const results: BenchResults = {
    date: '2026-11-27',
    platform: 'darwin',
    arch: 'arm64',
    packaged: true,
    repo: { source: '/repo', commit: 'abc1234', files: 471, lines: 122_609 },
    index: { nodes: 5_501, edges: 27_931 },
    samples: {
      startup: [2_100, 1_400, 1_500],
      progressVisible: [110, 95, 130],
      coldIndex: [9_300, 8_800, 9_100],
      warmIndex: [1_900, 10_200],
      mapFetch: [700, 650],
      openToMap: [10_900],
    },
    failures: [],
  };

  it('prints one row per metric with its budget, median, worst and verdict', () => {
    const table = formatBenchTable(results);
    assert.match(table, /^\| Metric \| Budget \| n \| Median \| Worst \| Verdict \|$/m);
    assert.match(table, /^\| Initial full index \(cold\) \| ≤ 180 s \| 3 \| 9\.1 s \| 9\.3 s \| within \|$/m);
    assert.match(table, /^\| Re-index after a one-file edit \(warm\) \| ≤ 10 s \| 2 \| 6\.05 s \| 10\.2 s \| over \|$/m);
    assert.match(table, /^\| App start → landing shown \| none set \| 3 \| 1\.5 s \| 2\.1 s \| no budget \|$/m);
  });

  it('names the platform, the build and the repository’s scale, which AD-15’s budgets depend on', () => {
    const table = formatBenchTable(results);
    assert.match(table, /darwin arm64, packaged build, 2026-11-27/);
    assert.match(table, /471 files, 122,609 lines at abc1234; last index 5,501 Nodes, 27,931 edges/);
  });

  it('marks a metric no sample reached, rather than leaving it out', () => {
    const table = formatBenchTable({ ...results, samples: { ...results.samples, warmIndex: [] } });
    assert.match(table, /^\| Re-index after a one-file edit \(warm\) \| ≤ 10 s \| 0 \| - \| - \| not measured \|$/m);
  });
});

describe('repoScale', () => {
  it('counts the tracked files and their lines (none in a binary), not untracked or ignored ones', () => {
    const dir = makeTempDir(TEMP_PREFIXES.fixture);
    made.push(dir);
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'a.ts'), 'export const a = 1;\nexport const b = 2;\n');
    writeFileSync(path.join(dir, 'README.md'), 'one line, no newline');
    writeFileSync(path.join(dir, '.gitignore'), 'build/\n');
    writeFileSync(path.join(dir, 'icon.png'), Buffer.from([0x89, 0x50, 0x00, 0x0a, 0x0a, 0x00]));
    commitAll(dir);
    mkdirSync(path.join(dir, 'build'));
    writeFileSync(path.join(dir, 'build', 'out.js'), 'x\n'.repeat(500));
    writeFileSync(path.join(dir, 'scratch.ts'), 'y\n'.repeat(50));

    assert.deepEqual(repoScale(dir), { files: 4, lines: 4, commit: shortHead(dir) });
  });
});

describe('editForWarmIndex', () => {
  it('appends a new function to a TypeScript file, a new one each round, and leaves the rest of the file as it was', () => {
    const dir = makeTempDir(TEMP_PREFIXES.fixture);
    made.push(dir);
    writeFileSync(path.join(dir, 'README.md'), '# not code\n');
    mkdirSync(path.join(dir, 'src'));
    const original = 'export function main(): number {\n  return 1;\n}\n';
    writeFileSync(path.join(dir, 'src', 'main.ts'), original);
    commitAll(dir);

    const first = editForWarmIndex(dir, 1);
    const second = editForWarmIndex(dir, 2);
    assert.equal(first, 'src/main.ts');
    assert.equal(second, 'src/main.ts');
    const text = readFileSync(path.join(dir, 'src', 'main.ts'), 'utf8');
    assert.ok(text.startsWith(original));
    assert.match(text, /export function drillerBenchEdit1\(\): number \{\n {2}return 1;\n\}/);
    assert.match(text, /export function drillerBenchEdit2\(\): number \{\n {2}return 2;\n\}/);
  });

  it('refuses a repository with no JavaScript or TypeScript file to edit', () => {
    const dir = makeTempDir(TEMP_PREFIXES.fixture);
    made.push(dir);
    writeFileSync(path.join(dir, 'main.py'), 'print(1)\n');
    commitAll(dir);
    assert.throws(() => editForWarmIndex(dir, 1), /no tracked \.ts, \.tsx, \.js, \.mjs or \.cjs file/);
  });
});
