/**
 * W-119: reading a Node's source for one-click-to-source, and resolving a
 * Node's `file` for the external editor. The `file` crosses the IPC boundary
 * from the renderer, so it is resolved under the open project and refused if
 * it would land outside — by a `../` path, or by a symlink inside the project
 * that points out of it. Run on real temporary folders.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { readSourceRange, resolveProjectFilePath } from './source-files';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A project with `src/orders.ts` (five lines), and a secret file outside it. */
function project(): { root: string; outside: string } {
  const base = mkdtempSync(path.join(os.tmpdir(), 'driller-source-'));
  made.push(base);
  const root = path.join(base, 'shop');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'orders.ts'), 'line 1\nline 2\nline 3\nline 4\nline 5\n');
  const outside = path.join(base, 'secrets.txt');
  writeFileSync(outside, 'do not read');
  return { root, outside };
}

const OUTSIDE = { status: 'error', message: 'Resolved path is outside the project root.' };

describe('W-119: resolving a Node’s file under the open project', () => {
  it('a file inside the project resolves to its real path', async () => {
    const { root } = project();
    assert.deepEqual(await resolveProjectFilePath(root, 'src/orders.ts'), {
      status: 'ok',
      absolutePath: realpathSync(path.join(root, 'src', 'orders.ts')),
    });
  });

  it('a ../ path out of the project is refused, even when the file exists', async () => {
    const { root } = project();
    assert.deepEqual(await resolveProjectFilePath(root, '../secrets.txt'), OUTSIDE);
  });

  it('a symlink inside the project that points out of it is refused', async () => {
    const { root, outside } = project();
    symlinkSync(outside, path.join(root, 'src', 'innocent.ts'));
    assert.deepEqual(await resolveProjectFilePath(root, 'src/innocent.ts'), OUTSIDE);
  });

  it('a sibling folder whose name merely starts with the project’s is outside it', async () => {
    const { root } = project();
    const sibling = `${root}-old`;
    mkdirSync(sibling);
    writeFileSync(path.join(sibling, 'a.ts'), 'x');
    assert.deepEqual(await resolveProjectFilePath(root, '../shop-old/a.ts'), OUTSIDE);
  });

  it('a project opened through a symlinked folder still reads its own files', async () => {
    const { root } = project();
    const link = `${root}-link`;
    symlinkSync(root, link);
    assert.equal((await resolveProjectFilePath(link, 'src/orders.ts')).status, 'ok');
  });
});

describe('W-119: reading a Node’s lines', () => {
  it('returns exactly the requested lines', async () => {
    const { root } = project();
    assert.deepEqual(await readSourceRange(root, 'src/orders.ts', 2, 4), { status: 'ok', content: 'line 2\nline 3\nline 4' });
  });

  it('Windows line endings read the same as Unix ones', async () => {
    const { root } = project();
    writeFileSync(path.join(root, 'src', 'crlf.ts'), 'one\r\ntwo\r\nthree\r\n');
    assert.deepEqual(await readSourceRange(root, 'src/crlf.ts', 1, 2), { status: 'ok', content: 'one\ntwo' });
  });

  it('a file that shrank since it was indexed says so, rather than returning what is left', async () => {
    const { root } = project();
    const result = await readSourceRange(root, 'src/orders.ts', 4, 12);
    assert.equal(result.status, 'error');
    assert.match(result.status === 'error' ? result.message : '', /only 5 line\(s\).*4-12.*re-indexing/);
  });

  it('a range that is not a range is refused before anything is read', async () => {
    const { root } = project();
    for (const [start, end] of [[0, 2], [3, 2], [Number.NaN, 2]] as const) {
      assert.deepEqual(await readSourceRange(root, 'src/orders.ts', start, end), { status: 'error', message: 'Invalid source range request.' });
    }
    assert.deepEqual(await readSourceRange(root, '', 1, 1), { status: 'error', message: 'Invalid source range request.' });
  });

  it('a range in a file outside the project is refused, not read', async () => {
    const { root } = project();
    assert.deepEqual(await readSourceRange(root, '../secrets.txt', 1, 1), OUTSIDE);
  });
});
