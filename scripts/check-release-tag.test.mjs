/**
 * W-146: the release workflow builds only when the pushed tag names the
 * version being released. A tag that disagrees with `apps/desktop`'s version
 * would publish installers that call themselves something else, and
 * auto-update compares those versions.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { releaseTagProblem } from './check-release-tag.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-release-tag.mjs');

describe('W-146: a release tag must name the app version', () => {
  it('v0.2.0 releases version 0.2.0', () => {
    assert.equal(releaseTagProblem('v0.2.0', '0.2.0'), null);
  });

  it('a tag for another version is refused, naming both', () => {
    assert.equal(releaseTagProblem('v0.3.0', '0.2.0'), 'The tag v0.3.0 does not match apps/desktop’s version 0.2.0: set the version, commit, then tag v0.2.0.');
  });

  it('a tag without the v, or not a version at all, is refused', () => {
    assert.match(releaseTagProblem('0.2.0', '0.2.0') ?? '', /v<version>/);
    assert.match(releaseTagProblem('release-1', '0.2.0') ?? '', /v<version>/);
  });

  it('run as the workflow runs it, a mismatched tag fails the step', () => {
    const result = spawnSync(process.execPath, [SCRIPT, 'v99.0.0'], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /v99\.0\.0 does not match/);
  });
});
