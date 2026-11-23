/**
 * W-151 (founder decision 2026-11-20): driller can keep a log, on this
 * computer only, of how often it is opened and how long reviews take, and
 * shows it to the user. Off until the user switches it on; nothing is sent
 * anywhere. Tested on a real folder, the way main uses it.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { USAGE_LOG_MAX_EVENTS, createUsageLog } from './usage-log';

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function logIn(now: () => Date) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'driller-usage-'));
  dirs.push(dir);
  const file = path.join(dir, 'driller-usage-log.json');
  return { file, log: createUsageLog({ file, now }) };
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const at = (iso: string) => () => new Date(iso);

describe('W-151: the local usage log', () => {
  it('is off until switched on: opening driller and reviewing record nothing, and no file is written', async () => {
    const { file, log } = logIn(at('2026-11-23T09:00:00.000Z'));
    await log.recordOpen();
    await log.recordReview(12 * MIN);
    assert.deepEqual(await log.summary(), { enabled: false, opensLast7Days: 0, opensLast30Days: 0, reviewsLast30Days: 0, medianReviewMs: null, since: null });
    assert.equal(existsSync(file), false);
  });

  it('switched on, it counts opens over the last 7 and 30 days and the reviews of the last 30, with their median', async () => {
    let now = new Date('2026-11-01T09:00:00.000Z');
    const { log } = logIn(() => now);
    await log.setEnabled(true);
    await log.recordOpen(); // 22 days before the summary
    await log.recordReview(30 * MIN);
    now = new Date('2026-11-20T09:00:00.000Z');
    await log.recordOpen();
    await log.recordReview(10 * MIN);
    now = new Date('2026-11-23T08:00:00.000Z');
    await log.recordOpen();
    await log.recordReview(20 * MIN);
    now = new Date('2026-11-23T09:00:00.000Z');
    assert.deepEqual(await log.summary(), {
      enabled: true,
      opensLast7Days: 2,
      opensLast30Days: 3,
      reviewsLast30Days: 3,
      medianReviewMs: 20 * MIN,
      since: '2026-11-01T09:00:00.000Z',
    });
  });

  it('switched off again, it stops recording and keeps what it has until cleared', async () => {
    const { log } = logIn(at('2026-11-23T09:00:00.000Z'));
    await log.setEnabled(true);
    await log.recordOpen();
    await log.setEnabled(false);
    await log.recordOpen();
    assert.equal((await log.summary()).opensLast7Days, 1);
    await log.clear();
    assert.deepEqual(await log.summary(), { enabled: false, opensLast7Days: 0, opensLast30Days: 0, reviewsLast30Days: 0, medianReviewMs: null, since: null });
  });

  it('persists across restarts: a new log over the same file reads what was kept', async () => {
    const { file, log } = logIn(at('2026-11-23T09:00:00.000Z'));
    await log.setEnabled(true);
    await log.recordOpen();
    const reopened = createUsageLog({ file, now: at('2026-11-23T10:00:00.000Z') });
    assert.equal((await reopened.summary()).opensLast7Days, 1);
    assert.equal((await reopened.summary()).enabled, true);
  });

  it('a review time that is not a sane duration is not recorded', async () => {
    const { log } = logIn(at('2026-11-23T09:00:00.000Z'));
    await log.setEnabled(true);
    for (const ms of [-1, Number.NaN, Number.POSITIVE_INFINITY, 2 * DAY]) await log.recordReview(ms);
    assert.equal((await log.summary()).reviewsLast30Days, 0);
  });

  it('a corrupt file reads as an empty log that is off, and is not thrown on', async () => {
    const { file, log } = logIn(at('2026-11-23T09:00:00.000Z'));
    writeFileSync(file, '{ not json');
    assert.equal((await log.summary()).enabled, false);
    await log.setEnabled(true);
    await log.recordOpen();
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).events.length, 1);
  });

  it(`keeps at most the newest events (${USAGE_LOG_MAX_EVENTS} by default), so the file stays small`, async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'driller-usage-'));
    dirs.push(dir);
    const file = path.join(dir, 'driller-usage-log.json');
    let tick = Date.parse('2026-11-23T00:00:00.000Z');
    const log = createUsageLog({ file, now: () => new Date((tick += 1)), maxEvents: 10 });
    await log.setEnabled(true);
    for (let i = 0; i < 15; i += 1) await log.recordOpen();
    const kept = JSON.parse(readFileSync(file, 'utf8')).events as { at: string }[];
    assert.equal(kept.length, 10);
    assert.equal(kept.at(-1)!.at, new Date(Date.parse('2026-11-23T00:00:00.000Z') + 15).toISOString(), 'the newest is kept');
  });
});
