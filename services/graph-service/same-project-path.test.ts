/**
 * W-067: the project-scoped operations (the MCP tools among them) compared
 * the caller's `projectPath` to the active one with a raw `!==`, so an
 * equivalent spelling — a trailing separator, a symlink, another case on a
 * case-insensitive volume — got a spurious "not the currently active
 * project". `sameProjectPath` compares what the paths name, not how they are
 * spelled.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { sameProjectPath } from './same-project-path';

let root: string;
let project: string;
let other: string;
before(() => {
  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'driller-project-path-')));
  project = path.join(root, 'Project');
  other = path.join(root, 'other');
  mkdirSync(project);
  mkdirSync(other);
  symlinkSync(project, path.join(root, 'link'));
});
after(() => rmSync(root, { recursive: true, force: true }));

describe('W-067: the same project, however it is spelled', () => {
  it('a trailing separator, and . or .. segments', () => {
    assert.equal(sameProjectPath(project, `${project}${path.sep}`), true);
    assert.equal(sameProjectPath(project, path.join(project, '..', 'Project', '.')), true);
  });

  it('a symlink to it', () => {
    assert.equal(sameProjectPath(project, path.join(root, 'link')), true);
  });

  it('another case, on a volume that ignores case', { skip: process.platform === 'linux' && 'case-sensitive by default' }, () => {
    const upper = path.join(root, 'PROJECT');
    let caseInsensitive = false;
    try {
      caseInsensitive = realpathSync.native(upper) === project;
    } catch {
      caseInsensitive = false;
    }
    assert.equal(sameProjectPath(project, upper), caseInsensitive, 'the same folder exactly when the volume says it is');
  });

  it('a different folder is never the same, nor a missing one, nor none', () => {
    assert.equal(sameProjectPath(project, other), false);
    assert.equal(sameProjectPath(project, path.join(root, 'missing')), false);
    assert.equal(sameProjectPath(undefined, project), false);
  });

  it('two spellings of a folder that does not exist (yet) still compare by their resolved paths', () => {
    const missing = path.join(root, 'missing');
    assert.equal(sameProjectPath(missing, `${missing}${path.sep}`), true);
  });
});
