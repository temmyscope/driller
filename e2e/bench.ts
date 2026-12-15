/**
 * W-155: the measuring parts of `npm run e2e -- --bench`, kept apart from the
 * app so `bench.test.ts` can prove each number means what its label says.
 *
 * The benchmark journeys (`journeys/bench.e2e.ts`) record what a user's open
 * of a repository produces, as the page sees it: every Graph Service status
 * message with the time it arrived, and every `window.driller.getCodeMap`
 * call with the time it was made and the time its reply landed (the IPC
 * counter). `measureOpen` turns one open's records into the AD-15 numbers:
 *
 * - progress visible: the open → the first `indexing` status for the project
 *   (the message the status line renders "Indexing…" from);
 * - index time: the `elapsedMs` the app's own `indexed` status carries, the
 *   figure the status line shows the user (its wall time from the open is
 *   kept too, as `indexWallMs`);
 * - Code Map fetch: the first `getCodeMap` call made after that `indexed`,
 *   from the call to its reply.
 *
 * Budgets come from arc42 §10 (AD-15). A budget is a ceiling, so a metric is
 * judged by its worst sample, never its median.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { isolatedGitEnv } from './fixtureProject';

/** One Graph Service status message as the page recorded it (`at`: page wall clock, ms). */
export interface RecordedStatus {
  at: number;
  state: string;
  path?: string;
  elapsedMs?: number;
  nodes?: number;
  edges?: number;
  message?: string;
}

/** One `getCodeMap` call: made at `at`, its reply landed at `settledAt` (page wall clock, ms). */
export interface TimedCall {
  at: number;
  settledAt?: number;
}

export interface OpenRecord {
  /** Wall-clock time of the click that opened the project (same clock as the page's: one machine). */
  openedAt: number;
  projectPath: string;
  statuses: readonly RecordedStatus[];
  codeMapCalls: readonly TimedCall[];
  /** When the first map card was seen, if the journey waited for one. */
  mapShownAt?: number;
  platform?: NodeJS.Platform;
}

export interface OpenMeasurement {
  progressVisibleMs: number;
  /** The app's own `elapsedMs` for the index (what the status line shows). */
  indexMs: number;
  /** The open → the `indexed` status arriving. */
  indexWallMs: number;
  nodes: number;
  edges: number;
  mapFetchMs: number;
  openToMapMs?: number;
}

/** Paths as the Graph Service reports them may differ in separators, a trailing one, and (Windows) letter case. */
function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  const norm = (p: string) => {
    const slashed = p.replace(/\\/g, '/').replace(/\/+$/, '');
    return platform === 'win32' ? slashed.toLowerCase() : slashed;
  };
  return norm(a) === norm(b);
}

/** The AD-15 numbers for one open of `projectPath`; throws when the records don't hold a finished index and fetch. */
export function measureOpen(record: OpenRecord): OpenMeasurement {
  const platform = record.platform ?? process.platform;
  const after = record.statuses.filter((s) => s.at >= record.openedAt);
  const ours = (s: RecordedStatus) => s.path !== undefined && samePath(s.path, record.projectPath, platform);

  const indexing = after.find((s) => s.state === 'indexing' && ours(s));
  const failed = after.find((s) => s.state === 'error' || s.state === 'exited');
  const indexed = indexing === undefined ? undefined : after.find((s) => s.state === 'indexed' && ours(s) && s.at >= indexing.at);
  if (failed !== undefined && (indexed === undefined || failed.at < indexed.at)) {
    throw new Error(`the index failed: ${failed.message ?? failed.state}`);
  }
  if (indexing === undefined) throw new Error(`no "indexing" status for ${record.projectPath} after the open`);
  if (indexed === undefined) throw new Error(`no "indexed" status for ${record.projectPath} after it started indexing`);
  if (indexed.elapsedMs === undefined || indexed.nodes === undefined || indexed.edges === undefined) {
    throw new Error('the "indexed" status carried no elapsedMs, nodes or edges');
  }

  const fetch = record.codeMapCalls.find((c) => c.at >= indexed.at && c.settledAt !== undefined);
  if (fetch === undefined) throw new Error('no Code Map fetch settled after the index');

  const measured: OpenMeasurement = {
    progressVisibleMs: indexing.at - record.openedAt,
    indexMs: indexed.elapsedMs,
    indexWallMs: indexed.at - record.openedAt,
    nodes: indexed.nodes,
    edges: indexed.edges,
    mapFetchMs: fetch.settledAt! - fetch.at,
  };
  if (record.mapShownAt !== undefined) measured.openToMapMs = record.mapShownAt - record.openedAt;
  return measured;
}

export interface Summary {
  n: number;
  min: number;
  median: number;
  max: number;
}

export function summarize(values: readonly number[]): Summary | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return { n: sorted.length, min: sorted[0]!, median, max: sorted[sorted.length - 1]! };
}

export type MetricId = 'startup' | 'progressVisible' | 'coldIndex' | 'warmIndex' | 'mapFetch' | 'openToMap';

export interface BenchMetric {
  id: MetricId;
  label: string;
  /** arc42 §10's ceiling, when it sets one. */
  budgetMs?: number;
}

/** What the benchmark measures, in report order. Budgets: arc42 §10 (AD-15, FR1). */
export const BENCH_METRICS: readonly BenchMetric[] = [
  { id: 'startup', label: 'App start → landing shown' },
  { id: 'progressVisible', label: 'Open → "Indexing…" status', budgetMs: 5_000 },
  { id: 'coldIndex', label: 'Initial full index (cold)', budgetMs: 180_000 },
  // 10 s, not AD-15's first 5 s: codebase-memory-mcp spends ~5.5 s per index
  // call on macOS whatever changed (W-155, W-150), raised to 7 s 2026-12-05;
  // then 10 s (2026-12-15) for Windows' 9.8 s (founder decisions).
  { id: 'warmIndex', label: 'Re-index after a one-file edit (warm)', budgetMs: 10_000 },
  { id: 'mapFetch', label: 'Code Map fetch (getCodeMap round trip)' },
  { id: 'openToMap', label: 'Open → first map card (cold)' },
];

export type Verdict = 'within' | 'over' | 'no budget';

/** A budget is a ceiling: the worst sample decides. */
export function judge(metric: BenchMetric, summary: Summary): Verdict {
  if (metric.budgetMs === undefined) return 'no budget';
  return summary.max <= metric.budgetMs ? 'within' : 'over';
}

export interface RepoScale {
  files: number;
  lines: number;
  commit: string;
}

export interface BenchResults {
  /** Local `YYYY-MM-DD`. */
  date: string;
  platform: NodeJS.Platform;
  arch: string;
  packaged: boolean;
  repo: RepoScale & { source: string };
  /** The last index's totals. */
  index?: { nodes: number; edges: number };
  samples: Record<MetricId, number[]>;
  /** Journeys that failed, with their first failure. */
  failures: string[];
}

export const emptySamples = (): Record<MetricId, number[]> => ({
  startup: [],
  progressVisible: [],
  coldIndex: [],
  warmIndex: [],
  mapFetch: [],
  openToMap: [],
});

/** `1234` → `1.23 s`; under a second, `340 ms`. Three significant figures at most. */
function seconds(ms: number): string {
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  return `${Number((ms / 1_000).toPrecision(3))} s`;
}

/** The Markdown summary: a header line naming the machine and repository, then one row per metric. */
export function formatBenchTable(results: BenchResults): string {
  const n = (value: number) => value.toLocaleString('en-US');
  const index = results.index === undefined ? '' : `; last index ${n(results.index.nodes)} Nodes, ${n(results.index.edges)} edges`;
  const lines = [
    `${results.platform} ${results.arch}, ${results.packaged ? 'packaged build' : 'dev app'}, ${results.date}. ` +
      `Repository ${results.repo.source}: ${n(results.repo.files)} files, ${n(results.repo.lines)} lines at ${results.repo.commit}${index}.`,
    '',
    '| Metric | Budget | n | Median | Worst | Verdict |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const metric of BENCH_METRICS) {
    const budget = metric.budgetMs === undefined ? 'none set' : `≤ ${seconds(metric.budgetMs)}`;
    const summary = summarize(results.samples[metric.id]);
    lines.push(
      summary === undefined
        ? `| ${metric.label} | ${budget} | 0 | - | - | not measured |`
        : `| ${metric.label} | ${budget} | ${summary.n} | ${seconds(summary.median)} | ${seconds(summary.max)} | ${judge(metric, summary)} |`,
    );
  }
  if (results.failures.length > 0) lines.push('', ...results.failures.map((f) => `Failed: ${f}`));
  return lines.join('\n');
}

function gitOut(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: isolatedGitEnv(),
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${result.error?.message ?? result.stderr.trim()}`);
  return result.stdout;
}

const trackedFiles = (dir: string) => gitOut(dir, ['ls-files', '-z']).split('\0').filter((f) => f !== '');

/** The repository's size as AD-15 states its scale: tracked files, and their lines (a binary file has none). */
export function repoScale(dir: string): RepoScale {
  const files = trackedFiles(dir);
  let lines = 0;
  for (const file of files) {
    let bytes: Buffer;
    try {
      bytes = readFileSync(path.join(dir, file));
    } catch {
      continue; // a submodule or a deleted-but-tracked path
    }
    if (bytes.subarray(0, 8_000).includes(0)) continue;
    const text = bytes.toString('utf8');
    if (text === '') continue;
    lines += text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  }
  return { files: files.length, lines, commit: gitOut(dir, ['rev-parse', '--short', 'HEAD']).trim() };
}

const EDITABLE = ['.ts', '.tsx', '.js', '.mjs', '.cjs'];

/**
 * The warm index's change: appends `drillerBenchEdit<round>` to the first
 * tracked JavaScript or TypeScript file (sorted by path), so the re-index has
 * one changed file holding one new function. Returns that file's path.
 */
export function editForWarmIndex(dir: string, round: number): string {
  const file = trackedFiles(dir)
    .sort()
    .find((f) => EDITABLE.includes(path.extname(f)));
  if (file === undefined) throw new Error(`no tracked ${EDITABLE.slice(0, -1).join(', ')} or ${EDITABLE.at(-1)} file to edit in ${dir}`);
  appendFileSync(path.join(dir, file), `\nexport function drillerBenchEdit${round}(): number {\n  return ${round};\n}\n`);
  return file;
}
