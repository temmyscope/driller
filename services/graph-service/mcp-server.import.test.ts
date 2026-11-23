/**
 * W-074: `mcp-server.ts` imported `index.ts` for the five compute functions
 * its tools call, and `index.ts` imports `mcp-server.ts` to start it. Since
 * `index.ts` starts the Graph Service when it loads — a record store, the
 * MCP port — importing the agent surface on its own started the whole
 * service, and its own half-initialized module with it ("Cannot access
 * 'MCP_SERVER_VERSION' before initialization"). So nothing could import it
 * outside the `index.ts` harness.
 *
 * Checked in a child process, because the failure is what a fresh import
 * does: importing the agent surface alone must start nothing.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('W-074: the agent surface can be imported on its own', () => {
  it('importing mcp-server.ts starts no Graph Service, and its exports are usable', () => {
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        './scripts/register-ts-test-loader.mjs',
        '--input-type=module',
        '-e',
        "const m = await import('./services/graph-service/mcp-server.ts'); console.log(JSON.stringify({ version: m.MCP_SERVER_VERSION, register: typeof m.registerLookupNodeTool }));",
      ],
      { cwd: APP, encoding: 'utf8', timeout: 20_000 },
    );
    assert.equal(child.status, 0, child.stderr);
    assert.doesNotMatch(child.stderr, /\[graph-service\]/, 'no Graph Service startup ran');
    const printed = JSON.parse(child.stdout.trim().split('\n').at(-1)!) as { version: string; register: string };
    assert.match(printed.version, /^\d+\.\d+\.\d+$/);
    assert.equal(printed.register, 'function');
  });
});
