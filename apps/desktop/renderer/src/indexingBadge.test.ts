/**
 * W-064: the "Indexing…" badge looked the same at 25 minutes as at 30
 * seconds. Past the target (AD-15: about three minutes for a large project)
 * it now says the run is taking longer than usual — once, as the polite
 * status region announces a change of its text — and turns to the warning
 * style.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { INDEXING_TARGET_MS, indexingTakingLongNote } from './App';

describe('W-064: an index that runs long', () => {
  it('within the target, nothing is added', () => {
    assert.equal(indexingTakingLongNote(30_000), null);
    assert.equal(indexingTakingLongNote(INDEXING_TARGET_MS), null);
  });

  it('past the target, it says so, and that it is still working', () => {
    assert.equal(indexingTakingLongNote(INDEXING_TARGET_MS + 1), 'taking longer than usual — still working');
    assert.equal(indexingTakingLongNote(25 * 60_000), 'taking longer than usual — still working');
  });

  it('the target is three minutes', () => {
    assert.equal(INDEXING_TARGET_MS, 3 * 60_000);
  });
});
