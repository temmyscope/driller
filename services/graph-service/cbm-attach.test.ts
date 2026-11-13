/**
 * W-083 (founder decision 2026-11-13): when a codebase-memory-mcp is already
 * running — a developer's own editor tooling, typically — driller attaches
 * to it instead of failing to index. Probed live: CBM refuses a client from
 * a different *build* even at the same version, and a client spawned from
 * the running daemon's own executable attaches. These are the two readings
 * that decision rests on: the refusal, and the running daemon's executable.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cbmDaemonExecutable, parseBuildConflict } from './cbm-attach';

const BUILD_CONFLICT = (active: string, requested: string) =>
  `codebase-memory-mcp: CBM could not start because a conflicting CBM process is active (build; active version ${active}, build 996bad5f; requested version ${requested}, build 2412e017). Close all CBM sessions and commands, then retry.`;

describe('W-083: reading CBM’s refusal', () => {
  it('a build conflict names both versions', () => {
    assert.deepEqual(parseBuildConflict(BUILD_CONFLICT('0.10.8', '0.10.8')), {
      activeVersion: '0.10.8',
      requestedVersion: '0.10.8',
    });
    assert.deepEqual(parseBuildConflict(BUILD_CONFLICT('0.11.0', '0.10.8')), {
      activeVersion: '0.11.0',
      requestedVersion: '0.10.8',
    });
  });

  it('any other refusal, or none, is not a build conflict', () => {
    const cacheConflict =
      'codebase-memory-mcp: CBM could not start because the active account daemon uses a different cache directory (active cache aaa; requested cache bbb).';
    for (const line of [cacheConflict, 'Connection closed', '', undefined]) {
      assert.equal(parseBuildConflict(line), undefined, String(line));
    }
  });
});

describe('W-083: finding the running daemon’s executable', () => {
  const PS = [
    '  501 /Users/me/.local/bin/codebase-memory-mcp',
    '  501 /Users/me/.local/bin/codebase-memory-mcp --cbm-daemon-internal',
    '  502 /Users/other/bin/codebase-memory-mcp --cbm-daemon-internal',
    '  501 /usr/bin/vim notes.txt',
  ].join('\n');

  it('the daemon this user runs, by the executable it was started from', () => {
    assert.equal(cbmDaemonExecutable(PS, 501), '/Users/me/.local/bin/codebase-memory-mcp');
  });

  it("never another user's daemon", () => {
    assert.equal(cbmDaemonExecutable(PS, 503), undefined);
    assert.equal(cbmDaemonExecutable(PS, 502), '/Users/other/bin/codebase-memory-mcp', 'that user’s own, for that user');
  });

  it('a path with spaces is kept whole', () => {
    const ps = '  501 /Users/me/Library/Application Support/cbm/codebase-memory-mcp --cbm-daemon-internal';
    assert.equal(cbmDaemonExecutable(ps, 501), '/Users/me/Library/Application Support/cbm/codebase-memory-mcp');
  });

  it('only a codebase-memory-mcp executable counts, whatever the flag beside it', () => {
    const ps = [
      '  501 /tmp/evil --cbm-daemon-internal',
      '  501 /opt/codebase-memory-mcp-helper --cbm-daemon-internal',
      '  501 codebase-memory-mcp --cbm-daemon-internal',
    ].join('\n');
    assert.equal(cbmDaemonExecutable(ps, 501), undefined, 'a bare name is not a path either');
  });

  it('no daemon running: nothing', () => {
    assert.equal(cbmDaemonExecutable('  501 /Users/me/.local/bin/codebase-memory-mcp\n', 501), undefined);
    assert.equal(cbmDaemonExecutable('', 501), undefined);
  });
});
