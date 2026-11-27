/**
 * W-155 (backlog item **W-155**): `npm run e2e -- --bench [--samples <n>]`, AD-15's budgets measured
 * on a real repository through the same launcher, isolation and teardown as
 * every journey (`E2E_APP=<packaged executable>` for a packaged build).
 *
 * Each sample is one journey: a fresh clone of the repository (`BENCH_REPO`,
 * default this checkout, so driller/app itself) in a fresh temp dir, so its
 * first index is cold; one app launch on a fresh userData. It measures:
 *
 * 1. startup: the app spawned → the landing's "Open a folder" seen over CDP
 *    (an upper bound: it includes attaching CDP);
 * 2. a cold open from Recent Projects: progress, the index, the Code Map
 *    fetch, and the open → the first map card;
 * 3. `BENCH_WARM_ROUNDS` warm opens: Close project, append one function to
 *    one file, reopen: the incremental re-index and its fetch.
 *
 * The numbers come from what the page saw (`bench.ts`'s `measureOpen`); the
 * run writes them to `e2e-artifacts/<run>/bench/` as `results.json` and
 * `summary.md`. A budget overshoot is a finding, not a failure: the run fails
 * only when a journey does.
 */
import path from 'node:path';

import type { Page } from 'playwright-core';

import {
  emptySamples,
  editForWarmIndex,
  measureOpen,
  repoScale,
  type BenchResults,
  type MetricId,
  type OpenMeasurement,
  type RecordedStatus,
  type RepoScale,
} from '../bench';
import { git } from '../fixtureProject';
import { realSleep, type Step } from '../harness';
import { firstFailure, reportDate, type Journey, type JourneyContext, type JourneyOutcome } from '../journey';
import { canvas, closeProjectButton, landingStep, recentProjectButton } from './common';

/** How long one index may take before the sample fails (AD-15's budget is 3 min; this leaves room to measure an overshoot). */
export const BENCH_INDEX_LIMIT_MS = 10 * 60_000;
/** One sample's wall limit: a cold and the warm opens, each up to the index limit. */
export const BENCH_JOURNEY_LIMIT_MS = 25 * 60_000;
export const BENCH_WARM_ROUNDS = 2;

const STATUS_KEY = '__drillerBenchStatuses';

/** Any map card: a Node card, a cluster card or a community card (a large repository opens on the latter two). */
const MAP_CARD_NAME = /^(Cluster of |Community )|, open Node detail$/;

/** Starts recording Graph Service status messages in the page, with their arrival times (once per page). */
async function recordStatuses(page: Page): Promise<void> {
  await page.evaluate((key) => {
    type Status = Record<string, unknown> & { state: string };
    const w = window as unknown as Record<string, unknown> & {
      driller: { onGraphServiceStatus: (callback: (status: Status) => void) => () => void };
    };
    if (Array.isArray(w[key])) return;
    const seen: unknown[] = [];
    w[key] = seen;
    w.driller.onGraphServiceStatus((s) =>
      seen.push({ at: Date.now(), state: s.state, path: s.path, elapsedMs: s.elapsedMs, nodes: s.nodes, edges: s.edges, message: s.message }),
    );
  }, STATUS_KEY);
}

const readStatuses = (page: Page) =>
  page.evaluate((key) => (window as unknown as Record<string, RecordedStatus[]>)[key] ?? [], STATUS_KEY);

/** Opens the project from Recent Projects and returns its measurement, once its index and Code Map fetch are done. */
async function openAndMeasure(ctx: JourneyContext): Promise<OpenMeasurement> {
  const { page } = ctx;
  await recordStatuses(page);
  const openedAt = Date.now();
  await recentProjectButton(page, ctx.projectName).click();
  // Watched beside the polling below, so the card's time isn't the poll's.
  const mapShown = canvas(page)
    .getByRole('button', { name: MAP_CARD_NAME })
    .first()
    .waitFor({ state: 'visible', timeout: BENCH_INDEX_LIMIT_MS })
    .then(() => Date.now());
  mapShown.catch(() => {});
  const deadline = openedAt + BENCH_INDEX_LIMIT_MS;
  let measured: OpenMeasurement | undefined;
  while (measured === undefined) {
    try {
      // Throws until the index and its Code Map fetch are both in the records.
      measured = measureOpen({
        openedAt,
        projectPath: ctx.projectPath,
        statuses: await readStatuses(page),
        codeMapCalls: (await ctx.ipc.calls()).filter((call) => call.method === 'getCodeMap'),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith('the index failed') || Date.now() > deadline) throw error;
      await realSleep(200);
    }
  }
  return { ...measured, openToMapMs: (await mapShown) - openedAt };
}

export interface BenchRun {
  journeys: Journey[];
  /** The whole run's wall limit: every sample at its own limit. */
  runLimitMs: number;
  results: (outcomes: readonly JourneyOutcome[], startedAt: Date, packaged: boolean) => BenchResults;
}

/** The benchmark's journeys, and what turns their records into results. `repo` is cloned, never touched. */
export function createBenchRun({ samples, repo, label }: { samples: number; repo: string; label: string }): BenchRun {
  const recorded = emptySamples();
  let scale: RepoScale | undefined;
  let index: BenchResults['index'];
  const push = (metric: MetricId, ms: number) => recorded[metric].push(ms);
  const keep = (measured: OpenMeasurement) => {
    push('progressVisible', measured.progressVisibleMs);
    push('mapFetch', measured.mapFetchMs);
    index = { nodes: measured.nodes, edges: measured.edges };
  };

  const warmRounds: Step<JourneyContext>[] = Array.from({ length: BENCH_WARM_ROUNDS }, (_, i) => ({
    name: `Close, edit one file, reopen: warm index ${i + 1}`,
    limitMs: BENCH_INDEX_LIMIT_MS + 60_000,
    run: async (ctx) => {
      await closeProjectButton(ctx.page).click();
      await recentProjectButton(ctx.page, ctx.projectName).waitFor({ state: 'visible' });
      editForWarmIndex(ctx.projectPath, i + 1);
      const measured = await openAndMeasure(ctx);
      keep(measured);
      push('warmIndex', measured.indexMs);
    },
  }));

  const journeys = Array.from({ length: samples }, (_, i): Journey => ({
    id: `bench-${i + 1}`,
    rows: ['W-155'],
    title: `benchmark sample ${i + 1} of ${samples}: start, cold index of ${label}, ${BENCH_WARM_ROUNDS} warm re-indexes`,
    wallLimitMs: BENCH_JOURNEY_LIMIT_MS,
    prepare: (env) => {
      const dir = env.makeFixtureDir();
      git(dir, ['clone', '--quiet', '--no-hardlinks', repo, '.']);
      scale ??= repoScale(dir);
      return { projectPath: dir };
    },
    steps: [
      {
        ...landingStep,
        run: async (ctx) => {
          await landingStep.run(ctx);
          push('startup', Date.now() - ctx.appStartedAt);
        },
      },
      {
        name: 'Open the repository: cold index and Code Map fetch',
        limitMs: BENCH_INDEX_LIMIT_MS + 60_000,
        run: async (ctx) => {
          const measured = await openAndMeasure(ctx);
          keep(measured);
          push('coldIndex', measured.indexMs);
          if (measured.openToMapMs !== undefined) push('openToMap', measured.openToMapMs);
        },
      },
      ...warmRounds,
    ],
  }));

  return {
    journeys,
    runLimitMs: samples * BENCH_JOURNEY_LIMIT_MS,
    results: (outcomes, startedAt, packaged) => ({
      date: reportDate(startedAt),
      platform: process.platform,
      arch: process.arch,
      packaged,
      repo: { source: label, ...(scale ?? { files: 0, lines: 0, commit: 'unknown' }) },
      index,
      samples: recorded,
      failures: outcomes.filter((o) => !o.ok).map((o) => `${o.journey.id}: ${firstFailure(o)}`),
    }),
  };
}

/** `BENCH_REPO`'s name in the results: this checkout is `driller/app`. */
export function benchRepoLabel(repo: string, appRoot: string): string {
  return path.resolve(repo) === path.resolve(appRoot) ? 'driller/app' : path.basename(path.resolve(repo));
}
