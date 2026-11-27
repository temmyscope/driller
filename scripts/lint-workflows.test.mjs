/**
 * `npm run lint` also checks the GitHub workflows with actionlint, so a file
 * GitHub would reject (ci.yml's `runner` context in a job's env, 2026-11-27)
 * fails before it is pushed. actionlint is a Go binary, not an npm package:
 * without it a local lint skips this check and says so; CI sets
 * `DRILLER_REQUIRE_ACTIONLINT=1`, so there a missing binary fails the lint.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { missingActionlint } from './lint-workflows.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'lint-workflows.mjs');
const BAD = path.join(HERE, 'fixtures', 'workflows', 'runner-in-job-env.yml');

const hasActionlint = spawnSync('actionlint', ['--version']).error === undefined;

function run(args, env) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}

describe('npm run lint checks the workflows with actionlint', () => {
  it('locally, a missing actionlint skips the check and says how to install it', () => {
    const outcome = missingActionlint(false);
    assert.equal(outcome.exitCode, 0);
    assert.match(outcome.message, /actionlint is not installed/);
    assert.match(outcome.message, /brew install actionlint/);
  });

  it('where it is required (CI), a missing actionlint fails the lint', () => {
    const outcome = missingActionlint(true);
    assert.equal(outcome.exitCode, 1);
    assert.match(outcome.message, /DRILLER_REQUIRE_ACTIONLINT/);
  });

  it('run with no actionlint on PATH and none required, it exits 0', () => {
    const result = run([], { PATH: '', DRILLER_REQUIRE_ACTIONLINT: '' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /actionlint is not installed/);
  });

  it('run with no actionlint on PATH and one required, it fails', () => {
    const result = run([], { PATH: '', DRILLER_REQUIRE_ACTIONLINT: '1' });
    assert.equal(result.status, 1);
  });

  it('a job env using the runner context fails the check', { skip: hasActionlint ? false : 'actionlint is not installed' }, () => {
    const result = run([BAD], {});
    assert.equal(result.status, 1);
    assert.match(result.stdout + result.stderr, /context "runner" is not allowed here/);
  });

  it('the repository’s own workflows pass', { skip: hasActionlint ? false : 'actionlint is not installed' }, () => {
    const result = run([], {});
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
