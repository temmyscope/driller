/**
 * W-124 / W-096: the local diagnostic log. One JSON object per line; never
 * blocking or failing the action that wrote it; and bounded — a long query
 * is cut, and past its size cap the log rolls over to one previous file, so
 * it can no longer grow for the life of the install.
 *
 * Run against a real temporary folder.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import type { DiagnosticLogEntry } from '@driller/ipc-contracts';

import { createDiagnosticLog, DIAGNOSTIC_QUERY_MAX_CHARS } from './diagnostic-log-file';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function logDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'driller-diaglog-'));
  made.push(dir);
  return dir;
}

const dismissed = (query: string): DiagnosticLogEntry => ({
  eventType: 'path-trace-dismissed',
  timestamp: '2026-11-21T10:00:00.000Z',
  query,
  resultStatus: 'found',
});
const lines = (file: string) => readFileSync(file, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as DiagnosticLogEntry);

describe('W-124: writing the diagnostic log', () => {
  it('each entry is one JSON line, in order', async () => {
    const file = path.join(logDir(), 'diagnostic.log');
    const log = createDiagnosticLog({ file });
    await log.append(dismissed('handleRequest'));
    await log.append(dismissed('serviceA -> repository'));
    assert.deepEqual(lines(file).map((e) => (e as { query: string }).query), ['handleRequest', 'serviceA -> repository']);
  });

  it('a write that fails (the log path is a folder) is swallowed and reported as text, never thrown', async () => {
    const dir = logDir();
    const file = path.join(dir, 'diagnostic.log');
    mkdirSync(file);
    const reported: unknown[][] = [];
    const log = createDiagnosticLog({ file, report: (...args) => reported.push(args) });
    await log.append(dismissed('handleRequest'));
    assert.equal(reported.length, 1);
    assert.ok(reported[0]!.every((value) => typeof value === 'string'));
  });
});

describe('W-096: the diagnostic log stays bounded', () => {
  it('a very long query is cut to its cap, marked, and the line is still valid JSON', async () => {
    const file = path.join(logDir(), 'diagnostic.log');
    const log = createDiagnosticLog({ file });
    await log.append(dismissed('x'.repeat(DIAGNOSTIC_QUERY_MAX_CHARS * 4)));
    const query = (lines(file)[0] as { query: string }).query;
    assert.equal(query.length, DIAGNOSTIC_QUERY_MAX_CHARS + 1);
    assert.ok(query.endsWith('…'));
  });

  it('past its size cap the log rolls over to one previous file and starts fresh', async () => {
    const dir = logDir();
    const file = path.join(dir, 'diagnostic.log');
    writeFileSync(file, `${'{"old":true}\n'.repeat(100)}`);
    const log = createDiagnosticLog({ file, maxBytes: 1_000 });
    await log.append(dismissed('after the cap'));
    assert.deepEqual(lines(file).map((e) => (e as { query: string }).query), ['after the cap']);
    assert.ok(existsSync(`${file}.1`), 'the full log was kept as the previous file');
  });

  it('only one previous file is kept: rolling over again replaces it', async () => {
    const dir = logDir();
    const file = path.join(dir, 'diagnostic.log');
    writeFileSync(`${file}.1`, 'the oldest\n');
    writeFileSync(file, `${'{"old":true}\n'.repeat(100)}`);
    const log = createDiagnosticLog({ file, maxBytes: 1_000 });
    await log.append(dismissed('newest'));
    assert.ok(!readFileSync(`${file}.1`, 'utf8').includes('the oldest'));
    assert.ok(statSync(`${file}.1`).size > 1_000);
  });
});
