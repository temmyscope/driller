/**
 * W-151 (founder decision 2026-11-20): the local, opt-in usage log in
 * Settings — how often driller is opened and how long PR reviews take,
 * recorded on this computer only and shown here. Off until switched on;
 * cleared here; nothing is sent anywhere (AD-21).
 *
 * A closed disclosure that reads the log only when opened, so opening
 * Settings costs nothing for it. Its own component, apart from Settings.tsx.
 */
import { useCallback, useState } from 'react';
import type { UsageLogSummary } from '@driller/ipc-contracts';
import { stripIpcErrorPrefix } from '@driller/ipc-contracts';

import { ActionableNotice } from './ActionableNotice';

type LoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  // `error`: the last change main refused, shown beside the log it left in place.
  | { kind: 'ready'; log: UsageLogSummary; error?: string }
  | { kind: 'error'; message: string };

const CHECKBOX_LABEL = 'Keep a usage log on this computer';

function messageOf(error: unknown): string {
  return stripIpcErrorPrefix(error instanceof Error ? error.message : String(error));
}

function minutes(ms: number): string {
  return ms < 60_000 ? 'under a minute' : `${Math.round(ms / 60_000)} min`;
}

const times = (count: number) => (count === 1 ? '1 time' : `${count} times`);
const reviews = (count: number) => (count === 1 ? '1 review' : `${count} reviews`);

/** What the log holds, in sentences. */
export function usageLogSentences(log: UsageLogSummary): string[] {
  if (log.since === null) {
    return ['Nothing recorded yet.'];
  }
  const lines = [`Opened ${times(log.opensLast7Days)} in the last 7 days, ${log.opensLast30Days} in the last 30.`];
  lines.push(
    log.medianReviewMs === null
      ? 'No reviews in the last 30 days.'
      : `${reviews(log.reviewsLast30Days)} in the last 30 days; the median took ${minutes(log.medianReviewMs)}.`,
  );
  lines.push(`Kept since ${log.since.slice(0, 10)}.`);
  return lines;
}

export function UsageLogSettings() {
  const [state, setState] = useState<LoadState>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);

  /** Runs `request`; on a refusal, `fallback` (the log as it was) stays on screen with the error, else the error alone. */
  const run = useCallback((request: () => Promise<UsageLogSummary>, fallback?: UsageLogSummary) => {
    setBusy(true);
    request().then(
      (log) => {
        setState({ kind: 'ready', log });
        setBusy(false);
      },
      (error: unknown) => {
        setState(fallback !== undefined ? { kind: 'ready', log: fallback, error: messageOf(error) } : { kind: 'error', message: messageOf(error) });
        setBusy(false);
      },
    );
  }, []);

  const handleToggle = useCallback(
    (event: React.SyntheticEvent<HTMLDetailsElement>) => {
      if (event.currentTarget.open && state.kind === 'idle') {
        setState({ kind: 'loading' });
        run(() => window.driller.getUsageLog());
      }
    },
    [run, state.kind],
  );

  const log = state.kind === 'ready' ? state.log : null;

  return (
    <details className="settings-panel__group settings-panel__usage-log" onToggle={handleToggle}>
      <summary>Usage log (this computer only)</summary>
      <p className="settings-panel__hint">
        When on, driller records here how often driller is opened and how long your PR reviews take (a review is a
        stretch in PR Review Mode of 10 seconds or more). Nothing is sent anywhere.
      </p>
      {state.kind === 'loading' && <p className="settings-panel__hint">Loading…</p>}
      {state.kind === 'error' && (
        <ActionableNotice tone="error" role="alert">
          {state.message}
        </ActionableNotice>
      )}
      {log !== null && (
        <>
          <label className="settings-panel__checkbox">
            <input
              type="checkbox"
              checked={log.enabled}
              disabled={busy}
              onChange={(event) => {
                // Changes at once (found live: waiting for main made a click
                // look ignored); a refusal puts it back, with the reason.
                const enabled = event.target.checked;
                setState({ kind: 'ready', log: { ...log, enabled } });
                run(() => window.driller.setUsageLogEnabled(enabled), log);
              }}
            />
            {CHECKBOX_LABEL}
          </label>
          <div role="status">
            {usageLogSentences(log).map((line) => (
              <p key={line} className="settings-panel__hint">
                {line}
              </p>
            ))}
          </div>
          <button
            type="button"
            className="settings-panel__action"
            disabled={busy || log.since === null}
            onClick={() => run(() => window.driller.clearUsageLog(), log)}
          >
            Clear the log
          </button>
          {state.kind === 'ready' && state.error !== undefined && (
            <ActionableNotice tone="error" role="alert">
              {state.error}
            </ActionableNotice>
          )}
        </>
      )}
    </details>
  );
}
