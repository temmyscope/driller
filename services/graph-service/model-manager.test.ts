/**
 * W-117: AD-18's "never a silently partial model" rests on one comparison in
 * `ensureLocalModel` — the downloaded file's SHA-256 against the one Hugging
 * Face's LFS pointer states — and nothing tested it: flipping `!==` to `===`
 * passed typecheck, lint and every test. These drive `ensureLocalModel` itself
 * with the metadata fetch mocked and a downloader that writes known bytes, so
 * a corrupt or truncated download must be refused and deleted, and a good one
 * accepted.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { ensureLocalModel } from './model-manager';

const GOOD_BYTES = Buffer.from('a complete GGUF, as published\n');
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const pointer = (hex: string) => `version https://git-lfs.github.com/spec/v1\noid sha256:${hex}\nsize ${GOOD_BYTES.length}\n`;

let userData: string;
beforeEach(() => {
  userData = mkdtempSync(path.join(os.tmpdir(), 'driller-model-'));
});
afterEach(() => {
  mock.restoreAll();
  rmSync(userData, { recursive: true, force: true });
});

/** Hugging Face's metadata answers with `body`; the download writes `bytes`. */
function setUp(body: string, bytes: Buffer) {
  mock.method(globalThis, 'fetch', async () => new Response(body, { status: 200 }));
  const downloaded: string[] = [];
  const download = async (fileName: string, dirPath: string): Promise<string> => {
    const file = path.join(dirPath, fileName);
    mkdirp(dirPath);
    writeFileSync(file, bytes);
    downloaded.push(file);
    return file;
  };
  return { download, downloaded };
}
function mkdirp(dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

describe('W-117: the downloaded model is checked against the published SHA-256', () => {
  it('bytes that match: the model is ready, and kept', async () => {
    const { download, downloaded } = setUp(pointer(sha256(GOOD_BYTES)), GOOD_BYTES);
    const ready = await ensureLocalModel({ userDataPath: userData, download });
    assert.equal(ready.path, downloaded[0]);
    assert.ok(existsSync(ready.path), 'the verified file stays');
  });

  it('a truncated download: refused as a checksum mismatch, and the file deleted', async () => {
    const { download, downloaded } = setUp(pointer(sha256(GOOD_BYTES)), GOOD_BYTES.subarray(0, 10));
    await assert.rejects(ensureLocalModel({ userDataPath: userData, download }), /checksum mismatch/);
    assert.equal(existsSync(downloaded[0]!), false, 'never left for a later run to mistake for a good one');
  });

  it('a corrupt download of the right size: refused too', async () => {
    const corrupt = Buffer.from(GOOD_BYTES);
    corrupt[0] = corrupt[0]! ^ 0xff;
    const { download } = setUp(pointer(sha256(GOOD_BYTES)), corrupt);
    await assert.rejects(ensureLocalModel({ userDataPath: userData, download }), /checksum mismatch/);
  });

  it('a pointer written in upper-case hex still matches the same bytes', async () => {
    const { download } = setUp(pointer(sha256(GOOD_BYTES).toUpperCase()), GOOD_BYTES);
    await ensureLocalModel({ userDataPath: userData, download });
  });
});

/** Metadata for each tier's file (by URL), and a download that writes `bytesFor(fileName)` or throws. */
function setUpTiers(bytesFor: (fileName: string) => Buffer | Error, sizeFor: (fileName: string) => number = (name) => {
  const bytes = bytesFor(name);
  return bytes instanceof Error ? 1000 : bytes.length;
}) {
  mock.method(globalThis, 'fetch', async (url: string | URL) => {
    const fileName = String(url).split('/').at(-1)!;
    const bytes = bytesFor(fileName);
    const hex = sha256(bytes instanceof Error ? Buffer.from('unused') : bytes);
    return new Response(`version https://git-lfs.github.com/spec/v1\noid sha256:${hex}\nsize ${sizeFor(fileName)}\n`, { status: 200 });
  });
  const attempts: string[] = [];
  const download = async (fileName: string, dirPath: string, _onProgress?: unknown, signal?: AbortSignal): Promise<string> => {
    attempts.push(fileName);
    if (signal?.aborted) throw new Error('The download was cancelled.');
    const bytes = bytesFor(fileName);
    if (bytes instanceof Error) throw bytes;
    mkdirSync(dirPath, { recursive: true });
    const file = path.join(dirPath, fileName);
    writeFileSync(file, bytes);
    return file;
  };
  return { download, attempts };
}

const PRIMARY = 'Qwen2.5-Coder-1.5B-Instruct-Q4_K_M.gguf';
const FALLBACK = 'Qwen2.5-Coder-0.5B-Instruct-Q4_K_M.gguf';
const PLENTY = async () => 100 * 1024 ** 3;

describe('W-101: when the chosen model cannot be had, the smaller one is tried', () => {
  it('the primary model’s download fails: the fallback is downloaded instead, and said to be the fallback', async () => {
    const { download, attempts } = setUpTiers((name) => (name === PRIMARY ? new Error('connection reset') : GOOD_BYTES));
    const ready = await ensureLocalModel({ userDataPath: userData, download, freeBytes: PLENTY, tier: 'primary' });
    assert.deepEqual(attempts, [PRIMARY, FALLBACK]);
    assert.equal(ready.tier, 'fallback');
    assert.equal(ready.model, FALLBACK);
  });

  it('both fail: the error names both', async () => {
    const { download } = setUpTiers(() => new Error('connection reset'));
    await assert.rejects(ensureLocalModel({ userDataPath: userData, download, freeBytes: PLENTY, tier: 'primary' }), /1\.5B.*connection reset[\s\S]*0\.5B.*connection reset/);
  });
});

describe('W-102: not enough disk space is said plainly, before downloading', () => {
  it('a drive without room for the model refuses with sizes, and downloads nothing', async () => {
    const { download, attempts } = setUpTiers(() => GOOD_BYTES, () => 900 * 1024 ** 2);
    await assert.rejects(
      ensureLocalModel({ userDataPath: userData, download, freeBytes: async () => 200 * 1024 ** 2, tier: 'fallback' }),
      /Not enough disk space for the local model: it needs 900 MB, and only 200 MB is free/,
    );
    assert.deepEqual(attempts, []);
  });
});

describe('W-100: a download in flight can be cancelled', () => {
  it('quitting mid-download rejects as cancelled, and does not fall back to the other model', async () => {
    const { attempts } = setUpTiers(() => GOOD_BYTES);
    const quitting = new AbortController();
    // A download that runs until it is cancelled.
    const download = async (fileName: string, _dir: string, _onProgress?: unknown, signal?: AbortSignal): Promise<string> => {
      attempts.push(fileName);
      return new Promise<string>((_, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('download aborted')), { once: true });
      });
    };
    const pending = ensureLocalModel({ userDataPath: userData, download, freeBytes: PLENTY, tier: 'primary', signal: quitting.signal });
    while (attempts.length === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    quitting.abort();
    await assert.rejects(pending, /cancelled/);
    assert.deepEqual(attempts, [PRIMARY], 'no fallback after a cancel');
  });
});
