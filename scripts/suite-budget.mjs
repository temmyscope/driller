/**
 * How long the whole `npm test` run may take before `find-tests.mjs` kills it,
 * for a machine of a given size.
 *
 * The limit is a hang guard, not a speed target. It was set to 240 s on
 * GitHub's public Linux runner: 4 vCPUs, so `node --test` (whose default is
 * `availableParallelism() - 1`) runs 3 test files at a time. A private
 * repository's runner has 2 vCPUs and runs 1, so the same suite takes about
 * three times as long there and was killed at 240 s with nothing wrong. A
 * machine running fewer files at once gets proportionally longer; one running
 * more never gets less than 240 s.
 */

export const SUITE_WALL_LIMIT_MS = 240_000;

/** The test files run at once when `SUITE_WALL_LIMIT_MS` was set. */
export const BUDGETED_WORKERS = 3;

/** How many test files run at once on a machine with `parallelism` cores: `node --test`'s own default. */
export function testWorkers(parallelism) {
  return Math.max(1, parallelism - 1);
}

/** The suite's wall limit on a machine with `parallelism` cores. */
export function suiteWallLimitMs(parallelism) {
  const workers = testWorkers(parallelism);
  if (workers >= BUDGETED_WORKERS) return SUITE_WALL_LIMIT_MS;
  return Math.ceil((SUITE_WALL_LIMIT_MS * BUDGETED_WORKERS) / workers);
}
