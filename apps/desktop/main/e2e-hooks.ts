/**
 * Dev-only e2e hook answers: what an e2e journey tells main in place of
 * what it cannot drive over CDP — the native folder picker (W-085), the
 * native save dialog behind File ▸ Export Code Map as Markdown… (W-148) —
 * and a stand-in cloud API key (W-039), so a real Cloud run can fail
 * against the e2e network guard without touching the OS keychain.
 *
 * The journey writes `E2E_HOOK_ANSWERS_FILE` into the run's temp userData;
 * main reads it each time it would ask, so a journey can change an answer
 * between two dialogs. Only behind `e2eHooksEnabled` — an unpackaged app
 * started with `DRILLER_E2E_HOOKS=1`, which only the e2e harness sets — so a
 * packaged build, or a dev app outside e2e, never reads the file at all.
 *
 * Free of Electron so it is tested on its own (`e2e-hooks.test.ts`); main
 * passes in `app.isPackaged`, `process.env` and `app.getPath('userData')`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { e2eHooksEnabled } from './head-drift';

export const E2E_HOOK_ANSWERS_FILE = 'driller-e2e-hook-answers.json';

/** `openFolder`, `saveMapAs`: absolute paths. `cloudKey`: any non-empty text. */
export type E2eHookKind = 'openFolder' | 'saveMapAs' | 'cloudKey';

export interface E2eHookGate {
  isPackaged: boolean;
  env: Readonly<Record<string, string | undefined>>;
  userDataDir: string;
}

/** The journey's answer for `kind`; `undefined` (ask the real way) when the hooks are off, or there is no usable answer. */
export function e2eHookAnswer(kind: E2eHookKind, { isPackaged, env, userDataDir }: E2eHookGate): string | undefined {
  if (!e2eHooksEnabled(isPackaged, env)) {
    return undefined;
  }
  let answers: unknown;
  try {
    answers = JSON.parse(readFileSync(path.join(userDataDir, E2E_HOOK_ANSWERS_FILE), 'utf8'));
  } catch {
    return undefined;
  }
  const value = typeof answers === 'object' && answers !== null ? (answers as Record<string, unknown>)[kind] : undefined;
  if (typeof value !== 'string' || value === '') {
    return undefined;
  }
  return kind === 'cloudKey' || path.isAbsolute(value) ? value : undefined;
}
