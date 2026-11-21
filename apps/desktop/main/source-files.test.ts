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

import { readSourceRange, resolveEditorTarget, resolveProjectFilePath } from './source-files';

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

/**
 * W-091: driller shows source as UTF-8 text. A binary file, or text in
 * another encoding, used to come back as replacement characters with no
 * error; now it says what it is.
 */
describe('W-091: a file that is not UTF-8 text', () => {
  it('a binary file is refused as binary, not shown as noise', async () => {
    const { root } = project();
    writeFileSync(path.join(root, 'src', 'logo.ts'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));
    assert.deepEqual(await readSourceRange(root, 'src/logo.ts', 1, 1), {
      status: 'error',
      message: 'src/logo.ts looks like a binary file, so it has no source to show.',
    });
  });

  it('text in another encoding (Latin-1) is refused as not UTF-8, rather than garbled', async () => {
    const { root } = project();
    writeFileSync(path.join(root, 'src', 'legacy.ts'), Buffer.from('const café = 1;\n', 'latin1'));
    assert.deepEqual(await readSourceRange(root, 'src/legacy.ts', 1, 1), {
      status: 'error',
      message: 'src/legacy.ts is not UTF-8 text; driller shows UTF-8 source only.',
    });
  });

  it('UTF-8 with accents, emoji and a byte-order mark reads as written', async () => {
    const { root } = project();
    writeFileSync(path.join(root, 'src', 'intl.ts'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('const café = "☕";\n', 'utf8')]));
    assert.deepEqual(await readSourceRange(root, 'src/intl.ts', 1, 1), { status: 'ok', content: 'const café = "☕";' });
  });
});

/**
 * W-052: "Open in external editor" sent a Node's start line straight to the
 * editor, even when the file had shrunk since it was indexed and the line no
 * longer exists. It is now checked the way reading the source is.
 */
describe('W-052: the file and line an editor is opened at', () => {
  it('a line inside the file resolves to the real path', async () => {
    const { root } = project();
    assert.deepEqual(await resolveEditorTarget(root, 'src/orders.ts', 3), { status: 'ok', absolutePath: realpathSync(path.join(root, 'src', 'orders.ts')) });
  });

  it('a line past the end of a file that shrank says so, rather than opening the editor somewhere else', async () => {
    const { root } = project();
    assert.deepEqual(await resolveEditorTarget(root, 'src/orders.ts', 12), {
      status: 'error',
      message: 'src/orders.ts now has only 5 line(s), so line 12 is gone. It may have changed since the last index — try re-indexing.',
    });
  });

  it('a file outside the project is refused, as for reading it', async () => {
    const { root } = project();
    assert.deepEqual(await resolveEditorTarget(root, '../secrets.txt', 1), OUTSIDE);
  });
});
