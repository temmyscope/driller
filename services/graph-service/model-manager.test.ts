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
