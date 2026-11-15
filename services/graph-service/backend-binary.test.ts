/**
 * W-164: a packaged driller could not start its graph backend. It launched
 * codebase-memory-mcp as `process.execPath` + the package's npm `bin.js` shim,
 * and in a packaged app `process.execPath` is the Electron binary with the
 * `RunAsNode` fuse off, so the shim never ran. The shim only finds the
 * package's native binary and runs it, so driller now runs that binary
 * itself, as W-083's attach path already does for a running daemon.
 *
 * These are the layouts that command has to come out right in: a checkout's
 * node_modules, a Windows install, and a packaged app, where the package sits
 * inside `app.asar` but its binary has to run from `app.asar.unpacked`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { backendBinaryCommand } from './backend-binary';

const CHECKOUT = '/Users/me/driller/app/node_modules/codebase-memory-mcp';
const PACKAGED = '/Applications/driller.app/Contents/Resources/app.asar/node_modules/codebase-memory-mcp';
const PACKAGED_UNPACKED =
  '/Applications/driller.app/Contents/Resources/app.asar.unpacked/node_modules/codebase-memory-mcp';

/** A filesystem that holds exactly `files`. */
const holding = (...files: string[]) => (file: string) => files.includes(file);

describe('W-164: the command that starts driller’s own backend', () => {
  it('runs the package’s native binary directly, never Node running its npm shim', () => {
    const binary = `${CHECKOUT}/bin/codebase-memory-mcp`;
    assert.deepEqual(
      backendBinaryCommand({ packageDir: CHECKOUT, platform: 'darwin', exists: holding(binary) }),
      { command: binary, args: [] },
    );
  });

  it('on Windows, runs the .exe the package downloads there', () => {
    const binary = `${CHECKOUT}/bin/codebase-memory-mcp.exe`;
    assert.deepEqual(
      backendBinaryCommand({ packageDir: CHECKOUT, platform: 'win32', exists: holding(binary) }),
      { command: binary, args: [] },
    );
  });

  it('in a packaged app, runs the copy unpacked beside the asar, since nothing inside an asar can be executed', () => {
    const unpacked = `${PACKAGED_UNPACKED}/bin/codebase-memory-mcp`;
    assert.deepEqual(
      backendBinaryCommand({ packageDir: PACKAGED, platform: 'darwin', exists: holding(unpacked) }),
      { command: unpacked, args: [] },
    );
  });

  it('a package that already resolved outside the asar is run from where it is', () => {
    const unpacked = `${PACKAGED_UNPACKED}/bin/codebase-memory-mcp`;
    assert.deepEqual(
      backendBinaryCommand({ packageDir: PACKAGED_UNPACKED, platform: 'darwin', exists: holding(unpacked) }),
      { command: unpacked, args: [] },
    );
  });

  it('a folder whose name only starts with app.asar is not taken for the archive', () => {
    const lookalike = '/Users/me/app.asar-notes/node_modules/codebase-memory-mcp';
    const binary = `${lookalike}/bin/codebase-memory-mcp`;
    assert.deepEqual(
      backendBinaryCommand({ packageDir: lookalike, platform: 'darwin', exists: holding(binary) }),
      { command: binary, args: [] },
    );
  });

  it('a binary that was never downloaded is refused by name, with how to get it, instead of a bare spawn failure', () => {
    assert.throws(
      () => backendBinaryCommand({ packageDir: CHECKOUT, platform: 'darwin', exists: holding() }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /native binary is missing/);
        assert.ok(error.message.includes(`${CHECKOUT}/bin/codebase-memory-mcp`), error.message);
        assert.match(error.message, /npm rebuild codebase-memory-mcp/);
        return true;
      },
    );
  });

  it('a packaged app missing its unpacked binary is refused, even though the package itself is in the asar', () => {
    const insideAsar = `${PACKAGED}/bin/codebase-memory-mcp`;
    assert.throws(
      () => backendBinaryCommand({ packageDir: PACKAGED, platform: 'darwin', exists: holding(insideAsar) }),
      /native binary is missing/,
    );
  });
});
