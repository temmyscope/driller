/**
 * W-032: Close project reaches main.
 *
 * Close used to be renderer-only, so main went on believing the project was
 * open. Three things followed from that one stale variable: a window refocus
 * could still find HEAD moved and re-index a project nobody had open; a key
 * save or backend switch was still relayed as a re-kick for it; and the Graph
 * Service was never told to stop generating. This pins the state main is left
 * in and what it tells the Graph Service.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { closeProject } from './project-close';

const PROJECT = '/work/driller';
const MOVE = { path: PROJECT, indexedHead: 'a'.repeat(40), currentHead: 'b'.repeat(40) };

describe('closeProject', () => {
  it('tells a running Graph Service which project closed, and leaves main with none open', () => {
    const closed = closeProject({ currentProjectPath: PROJECT, pendingHeadMove: undefined, serviceRunning: true });
    assert.deepEqual(closed.message, { type: 'graphService:projectClosed', path: PROJECT });
    assert.equal(closed.currentProjectPath, null);
  });

  it('drops a HEAD move still pending for the closed project, so it cannot tag a later project’s statuses', () => {
    const closed = closeProject({ currentProjectPath: PROJECT, pendingHeadMove: MOVE, serviceRunning: true });
    assert.equal(closed.pendingHeadMove, undefined);
  });

  it('still forgets the project when no Graph Service is running, and sends nothing', () => {
    const closed = closeProject({ currentProjectPath: PROJECT, pendingHeadMove: MOVE, serviceRunning: false });
    assert.equal(closed.message, null);
    assert.equal(closed.currentProjectPath, null);
    assert.equal(closed.pendingHeadMove, undefined);
  });

  it('is a no-op with no project open: nothing to tell anyone', () => {
    const closed = closeProject({ currentProjectPath: null, pendingHeadMove: undefined, serviceRunning: true });
    assert.equal(closed.message, null);
    assert.equal(closed.currentProjectPath, null);
  });
});
