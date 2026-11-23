/**
 * W-148: File ▸ Export Code Map as Markdown… — main asks the Graph Service for
 * the Markdown, lets the engineer choose where to save it (the project folder,
 * `driller-map.md`, offered first, since the point is to commit it), and
 * writes it there. Nothing is written without that choice; driller otherwise
 * never writes into the project (AD-17).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import type { MapMarkdownResult } from '@driller/ipc-contracts';

import { createMapExportRelay, exportMapMarkdown, isExportMapMarkdownResultMessage } from './map-export';

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const PROJECT = '/work/shop';
const OK: MapMarkdownResult = { status: 'ok', projectName: 'shop', markdown: '# Code Map: shop\n' };

/** A relay over a fake Graph Service that answers each request with `answer`. */
function relayAnswering(answer: MapMarkdownResult | 'never', running = true) {
  const sent: unknown[] = [];
  const timers: (() => void)[] = [];
  const relay = createMapExportRelay({
    service: () =>
      running
        ? {
            postMessage: (message: { requestId: number }) => {
              sent.push(message);
              if (answer !== 'never') queueMicrotask(() => relay.settleReply(message.requestId, answer));
            },
          }
        : null,
    setTimer: (callback) => {
      timers.push(callback);
      return timers.length;
    },
    clearTimer: () => {},
  });
  return { relay, sent, fireTimeout: () => timers.forEach((callback) => callback()) };
}

describe('W-148: exporting the Code Map as Markdown', () => {
  it('saves the map where the engineer chose, offering driller-map.md in the project first', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'driller-export-'));
    dirs.push(dir);
    const { relay, sent } = relayAnswering(OK);
    let offered: string | undefined;
    const outcome = await exportMapMarkdown({
      projectPath: PROJECT,
      relay,
      chooseFile: async (defaultPath) => {
        offered = defaultPath;
        return path.join(dir, 'driller-map.md');
      },
    });
    assert.equal(offered, path.join(PROJECT, 'driller-map.md'));
    assert.deepEqual(sent, [{ type: 'graphService:exportMapMarkdown', projectPath: PROJECT, requestId: 1 }]);
    assert.deepEqual(outcome, { status: 'saved', path: path.join(dir, 'driller-map.md') });
    assert.equal(readFileSync(path.join(dir, 'driller-map.md'), 'utf8'), '# Code Map: shop\n');
  });

  it('cancelled in the save dialog: nothing is written', async () => {
    const { relay } = relayAnswering(OK);
    assert.deepEqual(await exportMapMarkdown({ projectPath: PROJECT, relay, chooseFile: async () => undefined }), { status: 'cancelled' });
  });

  it('with no project open, it says so and asks nothing', async () => {
    const { relay, sent } = relayAnswering(OK);
    const outcome = await exportMapMarkdown({ projectPath: null, relay, chooseFile: async () => assert.fail('no dialog') });
    assert.deepEqual(outcome, { status: 'error', message: 'Open a project first: there is no Code Map to export.' });
    assert.deepEqual(sent, []);
  });

  it('a map the Graph Service cannot give is reported before any dialog', async () => {
    const { relay } = relayAnswering({ status: 'error', message: 'No project has finished indexing yet.' });
    const outcome = await exportMapMarkdown({ projectPath: PROJECT, relay, chooseFile: async () => assert.fail('no dialog') });
    assert.deepEqual(outcome, { status: 'error', message: 'No project has finished indexing yet.' });
  });

  it('a Graph Service that is not running, or never answers, is an error, not a hang', async () => {
    assert.deepEqual(await relayAnswering(OK, false).relay.request(PROJECT), { status: 'error', message: 'Graph Service is not running.' });
    const silent = relayAnswering('never');
    const pending = silent.relay.request(PROJECT);
    silent.fireTimeout();
    assert.deepEqual(await pending, { status: 'error', message: 'Timed out waiting for the Graph Service to export the Code Map.' });
  });

  it('a file that cannot be written is reported with the reason', async () => {
    const { relay } = relayAnswering(OK);
    const outcome = await exportMapMarkdown({ projectPath: PROJECT, relay, chooseFile: async () => '/no/such/dir/driller-map.md' });
    assert.equal(outcome.status, 'error');
    assert.match((outcome as { message: string }).message, /^Could not save the Code Map to \/no\/such\/dir\/driller-map\.md: ENOENT/);
  });

  it('recognises the Graph Service reply, and nothing else', () => {
    assert.equal(isExportMapMarkdownResultMessage({ type: 'graphService:exportMapMarkdownResult', requestId: 3, result: OK }), true);
    assert.equal(isExportMapMarkdownResultMessage({ type: 'graphService:exportMapMarkdownResult', requestId: '3', result: OK }), false);
    assert.equal(isExportMapMarkdownResultMessage({ type: 'graphService:codeMap' }), false);
  });
});
