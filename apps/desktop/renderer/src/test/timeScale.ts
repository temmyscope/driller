/**
 * W-172: how far the DOM tests stretch their wait budgets. Budgets used to
 * double on CI and otherwise assume an idle machine; under heavy load (two
 * full suites at once, a busy laptop) a Revealed test lost the race with its
 * own budget while passing alone. They now stretch with the machine's load
 * too, read once when a test file starts.
 *
 * Capped at `MAX_TIME_SCALE` so the longest budget in use (4 s) stays inside
 * the runner's 20 s per-test limit (`scripts/find-tests.mjs`): a test that
 * still times out is reported by its own wait, never killed by the runner.
 * Performance budgets (`revealView.test.ts`'s) do not use this — stretching a
 * speed check with the load would hide the slowdown it exists to catch.
 */
import os from 'node:os';
import { env } from 'node:process';

export const MAX_TIME_SCALE = 4;

/** The scale for a machine: ×2 on CI, times the 1-minute load per core when above 1, at most `MAX_TIME_SCALE`. */
export function timeScaleFor({ ci, load1, cpus }: { ci: boolean; load1: number; cpus: number }): number {
  const perCore = cpus > 0 && Number.isFinite(load1) ? load1 / cpus : 0;
  return Math.min(MAX_TIME_SCALE, (ci ? 2 : 1) * Math.max(1, perCore));
}

/** This machine's scale, as this test file started. */
export const TIME_SCALE = timeScaleFor({
  ci: env.CI === 'true',
  load1: os.loadavg()[0] ?? 0,
  cpus: typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length,
});
