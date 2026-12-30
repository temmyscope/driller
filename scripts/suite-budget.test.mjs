/**
 * The `npm test` suite's wall limit, scaled by how many test files run at
 * once. The 240 s limit was set on GitHub's public Linux runner (4 vCPUs, so
 * `node --test` runs 3 files at a time); a private repository's runner has 2
 * vCPUs and runs 1, so the same suite takes about three times as long there.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { suiteWallLimitMs, testWorkers } from './suite-budget.mjs';

describe('npm test: the suite wall limit follows the machine', () => {
  it('on a public repository runner (4 vCPUs) 3 files run at once, within 240 s', () => {
    assert.equal(testWorkers(4), 3);
    assert.equal(suiteWallLimitMs(4), 240_000);
  });

  it('on a private repository runner (2 vCPUs) 1 file runs at a time, so the suite gets three times as long', () => {
    assert.equal(testWorkers(2), 1);
    assert.equal(suiteWallLimitMs(2), 720_000);
  });

  it('with 3 vCPUs, 2 files at once get half again as long', () => {
    assert.equal(testWorkers(3), 2);
    assert.equal(suiteWallLimitMs(3), 360_000);
  });

  it('a single core still runs one file, never none', () => {
    assert.equal(testWorkers(1), 1);
    assert.equal(suiteWallLimitMs(1), 720_000);
  });

  it('more cores never shorten the limit below 240 s', () => {
    assert.equal(testWorkers(12), 11);
    assert.equal(suiteWallLimitMs(12), 240_000);
  });
});
