/**
 * W-148 (founder decision 2026-11-20): File ▸ Export Code Map as Markdown… —
 * the Graph Service builds the Markdown (`map-markdown.ts`), the engineer
 * chooses where to save it, and it is written there. The project folder's
 * `driller-map.md` is offered first, since the point is to commit it beside
 * the code; nothing is written without that choice (driller otherwise never
 * writes into the project, AD-17).
 *
 * Free of Electron so it is tested on its own (`map-export.test.ts`): the
 * dialog is passed in, and `index.ts` wires the real one and the menu item.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { GraphServiceExportMapMarkdownResultMessage, MapMarkdownResult } from '@driller/ipc-contracts';

const EXPORT_REQUEST_TIMEOUT_MS = 30_000;

export const MAP_EXPORT_FILE_NAME = 'driller-map.md';

export interface MapExportRelay {
  request(projectPath: string): Promise<MapMarkdownResult>;
  settleReply(requestId: number, result: MapMarkdownResult): void;
  settleAll(message: string): void;
}

/** Main's relay for `graphService:exportMapMarkdown` — one pending entry per request, a timeout, settled on exit. */
export function createMapExportRelay(deps: {
  service: () => { postMessage(message: unknown): void } | null;
  setTimer: (callback: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  timeoutMs?: number;
}): MapExportRelay {
  const pending = new Map<number, { resolve: (result: MapMarkdownResult) => void; timer: unknown }>();
  let nextRequestId = 0;
  const settle = (requestId: number, result: MapMarkdownResult) => {
    const entry = pending.get(requestId);
    if (entry === undefined) return;
    pending.delete(requestId);
    deps.clearTimer(entry.timer);
    entry.resolve(result);
  };
  return {
    request(projectPath) {
      const service = deps.service();
      if (service === null) {
        return Promise.resolve({ status: 'error', message: 'Graph Service is not running.' });
      }
      const requestId = ++nextRequestId;
      const promise = new Promise<MapMarkdownResult>((resolve) => {
        const timer = deps.setTimer(
          () => settle(requestId, { status: 'error', message: 'Timed out waiting for the Graph Service to export the Code Map.' }),
          deps.timeoutMs ?? EXPORT_REQUEST_TIMEOUT_MS,
        );
        pending.set(requestId, { resolve, timer });
      });
      try {
        service.postMessage({ type: 'graphService:exportMapMarkdown', projectPath, requestId });
      } catch (error) {
        settle(requestId, { status: 'error', message: `Failed to ask the Graph Service for the Code Map: ${error instanceof Error ? error.message : String(error)}` });
      }
      return promise;
    },
    settleReply: settle,
    settleAll(message) {
      for (const requestId of [...pending.keys()]) settle(requestId, { status: 'error', message });
    },
  };
}

/** True for a well-formed `graphService:exportMapMarkdownResult` reply. */
export function isExportMapMarkdownResultMessage(message: unknown): message is GraphServiceExportMapMarkdownResultMessage {
  if (typeof message !== 'object' || message === null) return false;
  const { type, requestId, result } = message as Record<string, unknown>;
  if (type !== 'graphService:exportMapMarkdownResult' || typeof requestId !== 'number' || typeof result !== 'object' || result === null) {
    return false;
  }
  const { status, markdown, projectName, message: text } = result as Record<string, unknown>;
  return status === 'ok' ? typeof markdown === 'string' && typeof projectName === 'string' : status === 'error' && typeof text === 'string';
}

export type MapExportOutcome = { status: 'saved'; path: string } | { status: 'cancelled' } | { status: 'error'; message: string };

/** The whole export: the Markdown, the engineer's choice of file, the write. */
export async function exportMapMarkdown({
  projectPath,
  relay,
  chooseFile,
}: {
  projectPath: string | null;
  relay: Pick<MapExportRelay, 'request'>;
  /** The save dialog: resolves to the chosen path, `undefined` when cancelled. */
  chooseFile: (defaultPath: string) => Promise<string | undefined>;
}): Promise<MapExportOutcome> {
  if (projectPath === null) {
    return { status: 'error', message: 'Open a project first: there is no Code Map to export.' };
  }
  const result = await relay.request(projectPath);
  if (result.status !== 'ok') {
    return result;
  }
  const file = await chooseFile(path.join(projectPath, MAP_EXPORT_FILE_NAME));
  if (file === undefined) {
    return { status: 'cancelled' };
  }
  try {
    await fs.writeFile(file, result.markdown, 'utf8');
  } catch (error) {
    return { status: 'error', message: `Could not save the Code Map to ${file}: ${error instanceof Error ? error.message : String(error)}` };
  }
  return { status: 'saved', path: file };
}
