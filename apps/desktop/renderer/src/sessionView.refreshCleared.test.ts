/**
 * W-060: a map refresh after a new `indexed` clears the Path Trace, the diff
 * scope and its blast radius — they were computed against the previous
 * index — and nothing said why they vanished. `refreshClearedNote` is the
 * sentence that says so, naming exactly what was on screen and cleared.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { refreshClearedNote } from './sessionView';

describe('W-060: what a refresh cleared, said', () => {
  it('a Path Trace alone', () => {
    assert.equal(
      refreshClearedNote({ pathTrace: true, diffScope: false, blastRadius: false }),
      'Re-indexed — the Path Trace was computed against the previous index, so it was cleared. Run it again.',
    );
  });

  it('a diff scope with its blast radius', () => {
    assert.equal(
      refreshClearedNote({ pathTrace: false, diffScope: true, blastRadius: true }),
      'Re-indexed — the diff scope and its blast radius were computed against the previous index, so they were cleared. Run them again.',
    );
  });

  it('all of them', () => {
    assert.equal(
      refreshClearedNote({ pathTrace: true, diffScope: true, blastRadius: true }),
      'Re-indexed — the Path Trace, the diff scope and its blast radius were computed against the previous index, so they were cleared. Run them again.',
    );
  });

  it('a diff scope alone', () => {
    assert.equal(
      refreshClearedNote({ pathTrace: false, diffScope: true, blastRadius: false }),
      'Re-indexed — the diff scope was computed against the previous index, so it was cleared. Run it again.',
    );
  });

  it('nothing on screen was cleared: nothing to say', () => {
    assert.equal(refreshClearedNote({ pathTrace: false, diffScope: false, blastRadius: false }), null);
  });
});
