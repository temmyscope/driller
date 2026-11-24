/**
 * W-149 (founder decision 2026-11-20): PR Review Mode says whether the change
 * on screen is still a size one review can cover — useful with agents still
 * adding to the branch — and, once it is not, suggests opening the PR now
 * and putting further changes in the next one.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { PR_SIZE_MAX_FILES, PR_SIZE_MAX_NODES, prSizeAdvice } from './prReviewMetrics';

describe('W-149: the PR size advice', () => {
  it('a small change: one review can cover it', () => {
    assert.deepEqual(prSizeAdvice(1, 1), { large: false, text: 'Size: 1 changed Node in 1 file — a size one review can cover.' });
  });

  it('at the limits, still one review', () => {
    assert.equal(prSizeAdvice(PR_SIZE_MAX_NODES, PR_SIZE_MAX_FILES).large, false);
  });

  it('past the Node limit: large, and the suggestion to start the next PR', () => {
    assert.deepEqual(prSizeAdvice(PR_SIZE_MAX_NODES + 1, 6), {
      large: true,
      text: `Size: ${PR_SIZE_MAX_NODES + 1} changed Nodes in 6 files — large for one review. If more is coming, consider opening this PR now and putting further changes in the next one.`,
    });
  });

  it('a few Nodes spread over many files is large too: the reviewer still has to visit each file', () => {
    assert.equal(prSizeAdvice(10, PR_SIZE_MAX_FILES + 1).large, true);
  });
});
