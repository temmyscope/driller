/**
 * W-172: the DOM tests' wait budgets scaled for CI only, so on a busy machine
 * (a load average near 24 on 2026-11-20) a Revealed test lost the race with
 * its own budget while passing alone. Budgets now scale with the machine's
 * load as well, within the test runner's own per-test limit.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MAX_TIME_SCALE, timeScaleFor } from './timeScale';

describe('W-172: how far the DOM tests stretch their wait budgets', () => {
  it('an idle laptop: the budgets as written', () => {
    assert.equal(timeScaleFor({ ci: false, load1: 1.5, cpus: 10 }), 1);
  });

  it('a CI runner, not busy: doubled, as before', () => {
    assert.equal(timeScaleFor({ ci: true, load1: 0.5, cpus: 4 }), 2);
  });

  it('a laptop running two full suites at once (load 24 on 10 cores): stretched by the load', () => {
    assert.equal(timeScaleFor({ ci: false, load1: 24, cpus: 10 }), 2.4);
  });

  it('however busy, never past the cap, so the longest budget (4 s) stays inside the runner’s 20 s per test', () => {
    assert.equal(timeScaleFor({ ci: true, load1: 200, cpus: 4 }), MAX_TIME_SCALE);
    assert.ok(4_000 * MAX_TIME_SCALE < 20_000);
  });

  it('a platform with no load average (Windows reports 0) is treated as idle', () => {
    assert.equal(timeScaleFor({ ci: false, load1: 0, cpus: 8 }), 1);
  });
});
