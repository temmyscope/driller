/**
 * W-029 / W-030: a diff-scope computation can be cancelled.
 *
 * main refuses a second `diffScope:compute` for a project while one is
 * pending ("already in progress"), and before this the only things that
 * freed that slot were the Graph Service's reply or main's own ~70 s
 * timeout. So a computation stuck behind a slow `git` left the user with a
 * disabled "Computing…" button and nothing to do but wait it out. Cancelling
 * settles the pending request, which is what frees the slot.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { DiffScopeResult } from '@driller/ipc-contracts';

import { cancelPendingDiffScope, DIFF_SCOPE_CANCELLED_RESULT, type PendingDiffScope } from './diff-scope-cancel';

const PROJECT = '/work/driller';
const OTHER = '/work/other';

/** A pending request as `requestComputeDiffScope` registers it, with its promise. */
function pend(pending: Map<string, PendingDiffScope>, project: string, requestId: number): Promise<DiffScopeResult> {
  return new Promise<DiffScopeResult>((resolve, reject) => {
    pending.set(project, { requestId, resolve, reject });
  });
}

describe('cancelPendingDiffScope', () => {
  it('settles the pending computation as cancelled and frees the project’s slot for a new one', async () => {
    const pending = new Map<string, PendingDiffScope>();
    const inFlight = pend(pending, PROJECT, 1);

    assert.equal(cancelPendingDiffScope(pending, PROJECT), true);

    assert.deepEqual(await inFlight, DIFF_SCOPE_CANCELLED_RESULT);
    assert.equal(pending.has(PROJECT), false, 'a new diffScope:compute is no longer refused as "already in progress"');
  });

  it('reports nothing to cancel when no computation is pending for that project', () => {
    const pending = new Map<string, PendingDiffScope>();
    assert.equal(cancelPendingDiffScope(pending, PROJECT), false);
  });

  it('leaves another project’s computation alone', () => {
    const pending = new Map<string, PendingDiffScope>();
    void pend(pending, OTHER, 7);

    assert.equal(cancelPendingDiffScope(pending, PROJECT), false);
    assert.equal(pending.get(OTHER)?.requestId, 7);
  });

  it('a non-string or empty project path cancels nothing', () => {
    const pending = new Map<string, PendingDiffScope>();
    void pend(pending, PROJECT, 1);
    for (const bad of [undefined, null, '', 3, {}]) {
      assert.equal(cancelPendingDiffScope(pending, bad), false, JSON.stringify(bad) ?? 'undefined');
    }
    assert.equal(pending.has(PROJECT), true);
  });

  it('says it was cancelled, not that it failed', () => {
    assert.equal(DIFF_SCOPE_CANCELLED_RESULT.status, 'error');
    assert.match(DIFF_SCOPE_CANCELLED_RESULT.message, /cancelled/i);
  });
});
