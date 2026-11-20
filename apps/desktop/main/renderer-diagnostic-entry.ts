/**
 * W-133: the diagnostic-log entries the renderer may send over
 * `diagnostic:log`, each with its own validator. The handler used to be one
 * hand-written `if` for the single event the renderer sends, so a second
 * renderer event meant rewriting it; now it is one entry in
 * `RENDERER_DIAGNOSTIC_EVENTS`.
 *
 * Events only main writes (`entry-pin-missing`) are deliberately absent: the
 * renderer can never forge them. Every validator rebuilds the entry from its
 * own fields, so nothing else on the object it was handed — a stray key, say —
 * is ever written to disk.
 *
 * Pure, with no Electron import, so it runs under `npm test`.
 */
import type { DiagnosticLogEntry } from '@driller/ipc-contracts';

type FieldsOf = Record<string, unknown>;

/** Per renderer-sent `eventType`: the validated entry, or `undefined` when a field is missing or wrong. */
export const RENDERER_DIAGNOSTIC_EVENTS: Readonly<Record<string, (fields: FieldsOf) => DiagnosticLogEntry | undefined>> = {
  'path-trace-dismissed': ({ timestamp, query, resultStatus }) =>
    typeof timestamp === 'string' &&
    typeof query === 'string' &&
    (resultStatus === 'found' || resultStatus === 'no-path-found' || resultStatus === 'ambiguous' || resultStatus === 'no-route')
      ? { eventType: 'path-trace-dismissed', timestamp, query, resultStatus }
      : undefined,
};

/** The entry to write for what the renderer sent, or `undefined` to drop it. */
export function parseRendererDiagnosticEntry(entry: unknown): DiagnosticLogEntry | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }
  const fields = entry as FieldsOf;
  const eventType = fields.eventType;
  if (typeof eventType !== 'string' || !Object.hasOwn(RENDERER_DIAGNOSTIC_EVENTS, eventType)) {
    return undefined;
  }
  return RENDERER_DIAGNOSTIC_EVENTS[eventType]!(fields);
}
