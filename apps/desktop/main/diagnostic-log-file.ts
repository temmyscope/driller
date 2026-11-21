/**
 * W-124 / W-096: the diagnostic log file, free of Electron so it can be
 * tested on a real folder (`diagnostic-log.test.ts`); `diagnostic-log.ts`
 * gives it the path under userData.
 *
 * Append-only, one JSON object per line (AD-21), best-effort: a failed write
 * is reported as text and never thrown, so it can never block the action
 * that logged it. Bounded (W-096): a query is cut to
 * `DIAGNOSTIC_QUERY_MAX_CHARS`, and once the file reaches `maxBytes` it is
 * renamed to `<file>.1` (replacing any older one) and a fresh file begins —
 * at most about twice the cap is ever kept.
 */
import { promises as fs } from 'node:fs';

import type { DiagnosticLogEntry } from '@driller/ipc-contracts';

export const DIAGNOSTIC_QUERY_MAX_CHARS = 500;
export const DIAGNOSTIC_LOG_MAX_BYTES = 1024 * 1024;

export interface DiagnosticLog {
  append(entry: DiagnosticLogEntry): Promise<void>;
}

function bounded(entry: DiagnosticLogEntry): DiagnosticLogEntry {
  if ('query' in entry && typeof entry.query === 'string' && entry.query.length > DIAGNOSTIC_QUERY_MAX_CHARS) {
    return { ...entry, query: `${entry.query.slice(0, DIAGNOSTIC_QUERY_MAX_CHARS)}…` };
  }
  return entry;
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await fs.stat(file)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw error;
  }
}

export function createDiagnosticLog({
  file,
  maxBytes = DIAGNOSTIC_LOG_MAX_BYTES,
  report = console.error,
}: {
  file: string;
  maxBytes?: number;
  report?: (...args: string[]) => void;
}): DiagnosticLog {
  return {
    async append(entry) {
      try {
        if ((await sizeOf(file)) >= maxBytes) {
          await fs.rename(file, `${file}.1`);
        }
        await fs.appendFile(file, `${JSON.stringify(bounded(entry))}\n`);
      } catch (error) {
        report('Failed to append diagnostic log entry.', error instanceof Error ? error.message : 'Unknown error');
      }
    },
  };
}
