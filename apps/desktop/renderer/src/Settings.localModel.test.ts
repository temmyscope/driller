/**
 * W-055: the "Local model" choice said nothing about whether the model is
 * on this machine and usable, so a user could pick it not knowing it still
 * has a ~1 GB download ahead, or that its download failed.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ModelStatusMessage } from '@driller/ipc-contracts';

import { localModelReadiness } from './Settings';

const at = '2026-11-21T10:00:00.000Z';
/** A model status as the Graph Service posts it; `fields` are one state's own (`Omit` over the union would keep only the shared ones). */
const status = (fields: { state: ModelStatusMessage['state'] } & Record<string, unknown>) =>
  ({ type: 'graphService:modelStatus', at, ...fields }) as unknown as ModelStatusMessage;

describe('W-055: what the Local model choice says about the model', () => {
  it('ready: says so', () => {
    assert.equal(localModelReadiness(status({ state: 'ready', model: 'qwen.gguf' })), 'downloaded and ready');
  });

  it('downloading: how far along', () => {
    assert.equal(localModelReadiness(status({ state: 'downloading', downloadedBytes: 450, totalBytes: 1000 })), 'downloading, 45%');
  });

  it('verifying: says so', () => {
    assert.equal(localModelReadiness(status({ state: 'verifying' })), 'checking the download');
  });

  it('failed: says it is not usable, and where to retry', () => {
    assert.equal(localModelReadiness(status({ state: 'error', message: 'checksum mismatch' })), 'download failed — Retry is in the status bar');
  });

  it('no status yet (never downloaded, or Cloud is in use): says the download is still to come', () => {
    assert.equal(localModelReadiness(null), 'downloads about 1 GB when first used');
  });
});
