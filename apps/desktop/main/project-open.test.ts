/**
 * W-170: opening a folder that no longer exists was accepted and indexed.
 * Found live on 2026-11-16: a Recent Projects entry, `services/feed`, had been
 * deleted from its repository. `detectGitRepo` never checks that a folder
 * exists, so it walked up to the repository's `.git` and reported a git repo,
 * and driller asked the backend to index nothing. The user got the backend's
 * generic "Pipeline failed" instead of being told the folder is gone.
 *
 * A folder is now checked before anything is recorded, spawned or indexed.
 */
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { detectGitRepo } from './git-detect';
import { decideFolderOpen } from './project-open';

let root: string;
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'driller-project-open-')));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A folder holding a git repository's `.git` directory. */
function repoAt(dir: string): string {
  mkdirSync(path.join(dir, '.git'), { recursive: true });
  return dir;
}

describe('W-170: a folder that is not there is refused before it is indexed', () => {
  it('a Recents folder deleted from its repository is refused as gone, not indexed as part of the repository', () => {
    const repo = repoAt(path.join(root, 'api'));
    const feed = path.join(repo, 'services', 'feed');
    mkdirSync(feed, { recursive: true });
    rmSync(feed, { recursive: true });

    // Why the check has to come first: git detection alone accepts it.
    assert.equal(detectGitRepo(feed).isGitRepo, true);

    const decision = decideFolderOpen(feed);
    assert.equal(decision.kind, 'refuse');
    assert.equal(decision.result.status, 'error');
    assert.equal(
      decision.result.status === 'error' && decision.result.message,
      `That folder no longer exists: ${feed}. It may have been moved or deleted.`,
    );
  });

  it('a missing folder outside any repository is refused as gone too, not as "not a git repository"', () => {
    const gone = path.join(root, 'nowhere', 'project');
    const decision = decideFolderOpen(gone);
    assert.equal(decision.kind, 'refuse');
    assert.equal(decision.result.status, 'error');
  });

  it('a file picked instead of a folder is refused as a file', () => {
    const repo = repoAt(path.join(root, 'api'));
    const readme = path.join(repo, 'README.md');
    writeFileSync(readme, '# api\n');
    const decision = decideFolderOpen(readme);
    assert.equal(decision.kind, 'refuse');
    assert.equal(
      decision.result.status === 'error' && decision.result.message,
      `That is a file, not a folder: ${readme}.`,
    );
  });

  it('a folder driller is not allowed to read is refused, saying so rather than calling it gone', () => {
    const locked = path.join(root, 'locked');
    const project = path.join(locked, 'project');
    mkdirSync(project, { recursive: true });
    chmodSync(locked, 0o000);
    try {
      const decision = decideFolderOpen(project);
      assert.equal(decision.kind, 'refuse');
      const message = decision.result.status === 'error' ? decision.result.message : '';
      assert.match(message, /^driller can't read that folder \(EACCES\):/);
      assert.ok(message.includes(project), message);
    } finally {
      chmodSync(locked, 0o755);
    }
  });
});

describe('W-170: a folder that is there opens as before', () => {
  it('a repository root opens, as the root', () => {
    const repo = repoAt(path.join(root, 'api'));
    assert.deepEqual(decideFolderOpen(repo), {
      kind: 'open',
      git: { isGitRepo: true, gitRootPath: repo, relation: 'root' },
    });
  });

  it('a folder inside a repository opens, under its parent repository', () => {
    const repo = repoAt(path.join(root, 'api'));
    const core = path.join(repo, 'services', 'core');
    mkdirSync(core, { recursive: true });
    assert.deepEqual(decideFolderOpen(core), {
      kind: 'open',
      git: { isGitRepo: true, gitRootPath: repo, relation: 'parent' },
    });
  });

  it('a folder outside any repository is still "not a git repository"', () => {
    const plain = path.join(root, 'notes');
    mkdirSync(plain);
    assert.deepEqual(decideFolderOpen(plain), {
      kind: 'refuse',
      result: { status: 'not-a-git-repo', path: plain },
    });
  });
});
