/**
 * W-120 / W-093 / W-094: `toProjectRelativePosixPath` turns whatever path the
 * backend reports (absolute or relative, either separator) into the
 * project-relative POSIX form `CodeMapNode.file` uses, so coverage gaps,
 * sections and source reads can match files. A path that leaves the project
 * is passed through best-effort but never silently: it warns, naming the
 * caller.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { toProjectRelativePosixPath } from './project-path';

const ROOT = '/work/shop';

function normalize(raw: string): { file: string; warnings: string[] } {
  const warnings: string[] = [];
  const file = toProjectRelativePosixPath(ROOT, raw, 'coverage gap file', (message) => warnings.push(message));
  return { file, warnings };
}

describe('W-120: a backend path becomes the project-relative form Nodes use', () => {
  it('an absolute path inside the project', () => {
    assert.deepEqual(normalize('/work/shop/src/orders.ts'), { file: 'src/orders.ts', warnings: [] });
  });

  it('a relative path with Windows separators', () => {
    assert.deepEqual(normalize('src\\orders\\save.ts'), { file: 'src/orders/save.ts', warnings: [] });
  });

  it('a relative path spelled with ./ and doubled slashes still names the same file', () => {
    assert.deepEqual(normalize('./src//orders.ts'), { file: 'src/orders.ts', warnings: [] });
  });

  it('an absolute path outside the project is passed through, with a warning naming the caller', () => {
    const { file, warnings } = normalize('/etc/passwd');
    assert.equal(file, '../../etc/passwd');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /coverage gap file "\/etc\/passwd" resolved outside the project root/);
  });

  it('W-093: a relative path that climbs out of the project warns too, as an absolute one does', () => {
    const { file, warnings } = normalize('src/../../other/secrets.ts');
    assert.equal(file, '../other/secrets.ts');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /resolved outside the project root/);
  });

  it('a relative path that climbs and comes back in is just a file inside', () => {
    assert.deepEqual(normalize('src/../lib/a.ts'), { file: 'lib/a.ts', warnings: [] });
  });

  it('W-094: an empty or blank path is reported, not silently turned into the project root', () => {
    for (const raw of ['', '   ']) {
      const { file, warnings } = normalize(raw);
      assert.equal(file, '', JSON.stringify(raw));
      assert.equal(warnings.length, 1, JSON.stringify(raw));
      assert.match(warnings[0]!, /coverage gap file is empty/);
    }
  });
});
