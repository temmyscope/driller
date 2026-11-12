/**
 * W-029 / W-030: cancelling a pending `diffScope:compute`, free of Electron
 * imports so it runs under `npm test` (the same reason `project-close.ts`
 * and `key-change-relay.ts` sit beside `index.ts`).
 *
 * `requestComputeDiffScope` refuses a second call for a project while one is
 * pending. Before this, only the Graph Service's reply or main's own ~70 s
 * timeout freed that slot — so a computation stuck behind a slow `git` left
 * the user with a disabled "Computing…" button and no way out but waiting.
 *
 * Cancelling settles the pending request. That is all it has to do:
 *
 *  - the slot is free, so a new computation is accepted at once;
 *  - a reply still on its way from the abandoned computation carries the old
 *    request id, and `settlePendingDiffScopeRequest` already drops a reply
 *    whose id is not the pending one, so it can never settle the new request.
 *
 * What it deliberately does not do is kill the abandoned `git` child in the
 * Graph Service. Each of those calls is bounded at 20 s with a SIGKILL
 * escalation of its own (`subprocess-runner.ts`), so the leftover is bounded
 * and harmless; threading an abort through six call sites to shave it would
 * be more machinery than the problem has.
 */

import type { DiffScopeResult } from '@driller/ipc-contracts';

/** One entry of main's `pendingDiffScopeResolvers`. */
export interface PendingDiffScope {
  requestId: number;
  resolve: (result: DiffScopeResult) => void;
  reject: (error: unknown) => void;
}

/**
 * What a cancelled computation settles as. `DiffScopeResult` has no cancelled
 * state, and adding one would widen a contract the agent surface shares for a
 * value only the renderer that asked for the cancel ever receives — and that
 * renderer has already moved on and ignores it. So it is an `error` whose
 * sentence says what actually happened, in case anything does show it.
 */
export const DIFF_SCOPE_CANCELLED_RESULT = {
  status: 'error',
  message: 'The diff-scope computation was cancelled.',
} as const satisfies DiffScopeResult;

/**
 * Settles `projectPath`'s pending computation as cancelled and frees its
 * slot. Returns whether there was one. `projectPath` arrives from the
 * renderer untyped at runtime, so anything but a non-empty string cancels
 * nothing.
 */
export function cancelPendingDiffScope(pending: Map<string, PendingDiffScope>, projectPath: unknown): boolean {
  if (typeof projectPath !== 'string' || projectPath.length === 0) {
    return false;
  }
  const entry = pending.get(projectPath);
  if (entry === undefined) {
    return false;
  }
  pending.delete(projectPath);
  entry.resolve(DIFF_SCOPE_CANCELLED_RESULT);
  return true;
}
