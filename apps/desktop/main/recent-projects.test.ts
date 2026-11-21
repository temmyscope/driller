/**
 * W-118: the Recent Projects list — most recently opened first, one entry per
 * folder however its path is spelled, and at most ten. The rule lived beside
 * the persisted store, where no test could reach it.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { RecentProject } from '@driller/ipc-contracts';

import { MAX_RECENT_PROJECTS, withProjectOpened } from './recent-projects';

const opened = (path: string, at = '2026-11-21T09:00:00.000Z'): RecentProject => ({ path, name: path.split('/').filter(Boolean).at(-1)!, lastOpenedAt: at });

describe('W-118: the Recent Projects list', () => {
  it('a project just opened goes first', () => {
    const list = withProjectOpened([opened('/work/api'), opened('/work/web')], opened('/work/cli'));
    assert.deepEqual(list.map((p) => p.path), ['/work/cli', '/work/api', '/work/web']);
  });

  it('reopening a project moves it to the front instead of listing it twice, with its new time', () => {
    const list = withProjectOpened([opened('/work/api'), opened('/work/web', '2026-11-01T00:00:00.000Z')], opened('/work/web'));
    assert.deepEqual(list.map((p) => p.path), ['/work/web', '/work/api']);
    assert.equal(list[0]!.lastOpenedAt, '2026-11-21T09:00:00.000Z');
  });

  it('the same folder with a trailing slash is the same project', () => {
    const list = withProjectOpened([opened('/work/api/')], opened('/work/api'));
    assert.deepEqual(list.map((p) => p.path), ['/work/api']);
  });

  it('keeps the ten most recent, dropping the oldest', () => {
    const ten = Array.from({ length: MAX_RECENT_PROJECTS }, (_, i) => opened(`/work/p${i}`));
    const list = withProjectOpened(ten, opened('/work/new'));
    assert.equal(MAX_RECENT_PROJECTS, 10);
    assert.equal(list.length, 10);
    assert.equal(list[0]!.path, '/work/new');
    assert.ok(!list.some((p) => p.path === '/work/p9'), 'the oldest is dropped');
  });

  it('a stored list that is not a list (a hand-edited settings file) is read as empty, not a crash', () => {
    const list = withProjectOpened({ broken: true } as unknown as RecentProject[], opened('/work/api'));
    assert.deepEqual(list.map((p) => p.path), ['/work/api']);
  });
});
