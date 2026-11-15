/**
 * W-082: the child-repo search in `detectGitRepo` skipped symlinked folders —
 * `Dirent.isDirectory()` is false for a symlink — so a project folder whose
 * repository is reached through a link read as "not a git repository". A link
 * to a folder now counts as one; a broken link is skipped, and a link that
 * loops back is bounded by the search's depth limit.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { detectGitRepo } from './git-detect';

let root: string;
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'driller-git-detect-')));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A folder holding a git repository's `.git` directory. */
function repoAt(dir: string): string {
  mkdirSync(path.join(dir, '.git'), { recursive: true });
  return dir;
}

describe('W-082: a repository reached through a symlinked folder', () => {
  it('is found, at the link', () => {
    const real = repoAt(path.join(root, 'checkouts', 'service'));
    const opened = path.join(root, 'workspace');
    mkdirSync(opened);
    symlinkSync(real, path.join(opened, 'service'));
    assert.deepEqual(detectGitRepo(opened), { isGitRepo: true, gitRootPath: path.join(opened, 'service'), relation: 'child' });
  });

  it('a broken link is skipped quietly', () => {
    const opened = path.join(root, 'workspace');
    mkdirSync(opened);
    symlinkSync(path.join(root, 'nowhere'), path.join(opened, 'gone'));
    assert.deepEqual(detectGitRepo(opened), { isGitRepo: false });
  });

  it('a link back to an ancestor ends, bounded by the depth limit', () => {
    const opened = path.join(root, 'workspace');
    mkdirSync(path.join(opened, 'a'), { recursive: true });
    symlinkSync(opened, path.join(opened, 'a', 'loop'));
    assert.deepEqual(detectGitRepo(opened), { isGitRepo: false });
  });

  it('a plain child folder is found as before', () => {
    const opened = path.join(root, 'workspace');
    repoAt(path.join(opened, 'service'));
    assert.deepEqual(detectGitRepo(opened), { isGitRepo: true, gitRootPath: path.join(opened, 'service'), relation: 'child' });
  });
});
