/**
 * W-118: the Recent Projects list — most recently opened first, one entry per
 * folder however its path is spelled, and at most ten. The rule lived beside
 * the persisted store, where no test could reach it.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { RecentProject } from '@driller/ipc-contracts';

import { MAX_KNOWN_PROJECTS, MAX_RECENT_PROJECTS, isFirstOpen, withProjectKnown, withProjectOpened } from './recent-projects';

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

/**
 * W-085: a project's first-ever open lands in Health Audit, and "first-ever"
 * was read off the Recent Projects list — which keeps only ten. A project
 * the engineer has opened many times, but not among their last ten, fell off
 * it and was greeted as brand new. driller now remembers every project it has
 * opened, apart from the list it shows.
 */
describe('W-085: whether this is a project’s first-ever open', () => {
  it('a project never opened before is a first open', () => {
    assert.equal(isFirstOpen([], [], '/work/payments'), true);
  });

  it('a project opened long ago, no longer among the ten recent, is not', () => {
    let known: string[] = [];
    let recent: RecentProject[] = [];
    for (const path of ['/work/payments', ...Array.from({ length: 12 }, (_, i) => `/work/p${i}`)]) {
      known = withProjectKnown(known, path);
      recent = withProjectOpened(recent, opened(path));
    }
    assert.ok(!recent.some((p) => p.path === '/work/payments'), 'it fell off the Recent list');
    assert.equal(isFirstOpen(known, recent, '/work/payments'), false);
  });

  it('spelled differently, it is the same project', () => {
    assert.equal(isFirstOpen(withProjectKnown([], '/work/payments/'), [], '/work/payments'), false);
  });

  it('an installation from before this remembered nothing: its Recent list still counts as known', () => {
    assert.equal(isFirstOpen([], [opened('/work/api')], '/work/api'), false);
  });

  it('remembers up to 1,000 projects, forgetting the longest unopened first', () => {
    let known: string[] = [];
    for (let i = 0; i <= MAX_KNOWN_PROJECTS; i += 1) known = withProjectKnown(known, `/work/p${i}`);
    assert.equal(known.length, MAX_KNOWN_PROJECTS);
    assert.equal(isFirstOpen(known, [], '/work/p0'), true, 'the oldest is forgotten');
    assert.equal(isFirstOpen(known, [], `/work/p${MAX_KNOWN_PROJECTS}`), false);
  });
});
