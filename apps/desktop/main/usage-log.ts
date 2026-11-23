/**
 * W-151 (founder decision 2026-11-20): the local, opt-in usage log — how
 * often driller is opened, and how long reviews take — kept on this computer
 * only and shown to the user in Settings. Nothing in it is sent anywhere
 * (AD-21). Free of Electron, so it is tested on a real folder
 * (`usage-log.test.ts`); `index.ts` gives it the file under userData.
 *
 * Off until the user switches it on: while off, nothing is recorded and no
 * file is written. Switching it off stops recording and keeps what is there
 * until the user clears it. One JSON file, `{enabled, events}`, rewritten
 * whole (write a temp file, then rename) on each change, holding at most the
 * newest `maxEvents` events. A missing or corrupt file reads as an empty log
 * that is off; a failed write is reported, never thrown.
 *
 * What a review is: one stretch in PR Review Mode (the renderer measures it,
 * and reports it only from 10 s, so a glance is not counted).
 */
import { promises as fs } from 'node:fs';

import type { UsageLogSummary } from '@driller/ipc-contracts';

export const USAGE_LOG_MAX_EVENTS = 5_000;

/** The longest review recorded; anything longer is a clock or a forgotten window, not a review. */
const MAX_REVIEW_MS = 24 * 60 * 60 * 1000;

type UsageEvent = { kind: 'opened'; at: string } | { kind: 'review'; at: string; ms: number };

interface UsageFile {
  enabled: boolean;
  events: UsageEvent[];
}

export interface UsageLog {
  setEnabled(enabled: boolean): Promise<void>;
  recordOpen(): Promise<void>;
  recordReview(ms: number): Promise<void>;
  summary(): Promise<UsageLogSummary>;
  clear(): Promise<void>;
}

function isEvent(value: unknown): value is UsageEvent {
  if (typeof value !== 'object' || value === null) return false;
  const { kind, at, ms } = value as Record<string, unknown>;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return false;
  return kind === 'opened' || (kind === 'review' && typeof ms === 'number' && Number.isFinite(ms));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function createUsageLog({
  file,
  now = () => new Date(),
  maxEvents = USAGE_LOG_MAX_EVENTS,
  report = console.error,
}: {
  file: string;
  now?: () => Date;
  maxEvents?: number;
  report?: (...args: string[]) => void;
}): UsageLog {
  const read = async (): Promise<UsageFile> => {
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<UsageFile>;
      return {
        enabled: parsed.enabled === true,
        events: Array.isArray(parsed.events) ? parsed.events.filter(isEvent) : [],
      };
    } catch {
      return { enabled: false, events: [] };
    }
  };

  const write = async (content: UsageFile): Promise<void> => {
    try {
      const temp = `${file}.tmp`;
      await fs.writeFile(temp, JSON.stringify({ ...content, events: content.events.slice(-maxEvents) }));
      await fs.rename(temp, file);
    } catch (error) {
      report('Failed to write the usage log.', error instanceof Error ? error.message : 'Unknown error');
    }
  };

  const append = async (event: UsageEvent): Promise<void> => {
    const content = await read();
    if (!content.enabled) return;
    await write({ ...content, events: [...content.events, event] });
  };

  return {
    async setEnabled(enabled) {
      const content = await read();
      if (content.enabled === enabled) return;
      await write({ ...content, enabled });
    },
    recordOpen: () => append({ kind: 'opened', at: now().toISOString() }),
    async recordReview(ms) {
      if (!Number.isFinite(ms) || ms < 0 || ms > MAX_REVIEW_MS) return;
      await append({ kind: 'review', at: now().toISOString(), ms: Math.round(ms) });
    },
    async summary() {
      const { enabled, events } = await read();
      const nowMs = now().getTime();
      const within = (event: UsageEvent, days: number) => nowMs - Date.parse(event.at) <= days * 24 * 60 * 60 * 1000;
      const opens = events.filter((event) => event.kind === 'opened');
      const reviews = events.filter((event): event is Extract<UsageEvent, { kind: 'review' }> => event.kind === 'review' && within(event, 30));
      return {
        enabled,
        opensLast7Days: opens.filter((event) => within(event, 7)).length,
        opensLast30Days: opens.filter((event) => within(event, 30)).length,
        reviewsLast30Days: reviews.length,
        medianReviewMs: median(reviews.map((event) => event.ms)),
        since: events[0]?.at ?? null,
      };
    },
    async clear() {
      const content = await read();
      if (content.events.length === 0) return;
      await write({ ...content, events: [] });
    },
  };
}
