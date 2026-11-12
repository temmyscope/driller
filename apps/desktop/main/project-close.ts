/**
 * W-032: what closing the open project does to main's own state, free of
 * Electron imports so it runs under `npm test` (the same reason
 * `key-change-relay.ts` and `code-map-reply.ts` sit beside `index.ts`).
 *
 * Close project used to be renderer-only. main's `currentProjectPath` was set
 * on open and never cleared, and everything gated on it kept firing for a
 * project nobody had open:
 *
 *  - the focus-time HEAD check (P5-a), which re-indexes on a checkout move;
 *  - the key-change and backend-switch relays, which re-kick generation;
 *  - and nothing told the Graph Service, so a summary run in flight carried
 *    on through every remaining Node — one paid request each, under Cloud.
 *
 * So closing clears the project here, which stops the first two by the gates
 * they already have, and returns the one message that stops the third.
 */

import type { GraphServiceProjectClosedRequest } from '@driller/ipc-contracts';

/** main's pending HEAD move (P5-a), opaque here beyond belonging to a project. */
export interface PendingHeadMoveLike {
  path: string;
}

export interface CloseProjectInput<Move extends PendingHeadMoveLike> {
  currentProjectPath: string | null;
  pendingHeadMove: Move | undefined;
  /** Whether a Graph Service is running and not shutting down. */
  serviceRunning: boolean;
}

export interface CloseProjectResult {
  /** Always `null`: after a close, main has no project open. */
  currentProjectPath: null;
  /** Always `undefined`: a HEAD move belonged to the project that just closed. */
  pendingHeadMove: undefined;
  /** What to post to the Graph Service, or `null` when there is nothing to tell or nobody to tell. */
  message: GraphServiceProjectClosedRequest | null;
}

export function closeProject<Move extends PendingHeadMoveLike>({
  currentProjectPath,
  serviceRunning,
}: CloseProjectInput<Move>): CloseProjectResult {
  return {
    currentProjectPath: null,
    pendingHeadMove: undefined,
    message:
      currentProjectPath !== null && serviceRunning
        ? { type: 'graphService:projectClosed', path: currentProjectPath }
        : null,
  };
}
