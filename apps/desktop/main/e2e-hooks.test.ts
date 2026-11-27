/**
 * The dev-only e2e hook answers (`e2e-hooks.ts`): what a journey tells main
 * in place of a native dialog it cannot drive, and that main never listens
 * outside a dev app under the e2e harness.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { E2E_HOOK_ANSWERS_FILE, e2eHookAnswer } from './e2e-hooks';

let userDataDir: string;
beforeEach(() => {
  userDataDir = mkdtempSync(path.join(os.tmpdir(), 'driller-e2e-hooks-test-'));
});
afterEach(() => {
  rmSync(userDataDir, { recursive: true, force: true });
});

const answer = (answers: unknown) => writeFileSync(path.join(userDataDir, E2E_HOOK_ANSWERS_FILE), JSON.stringify(answers));
const underE2e = () => ({ isPackaged: false, env: { DRILLER_E2E_HOOKS: '1' }, userDataDir });

describe('e2e hook answers: only a dev app under the e2e harness listens', () => {
  it('a dev app started by the harness takes the journey’s answers', () => {
    answer({ openFolder: '/tmp/project', saveMapAs: '/tmp/out/map.md', cloudKey: 'not-a-real-key' });
    assert.equal(e2eHookAnswer('openFolder', underE2e()), '/tmp/project');
    assert.equal(e2eHookAnswer('saveMapAs', underE2e()), '/tmp/out/map.md');
    assert.equal(e2eHookAnswer('cloudKey', underE2e()), 'not-a-real-key');
  });

  it('a packaged build never does, even with the harness’s variable and the file in place', () => {
    answer({ openFolder: '/tmp/project', saveMapAs: '/tmp/out/map.md', cloudKey: 'not-a-real-key' });
    const packaged = { ...underE2e(), isPackaged: true };
    assert.equal(e2eHookAnswer('openFolder', packaged), undefined);
    assert.equal(e2eHookAnswer('saveMapAs', packaged), undefined);
    assert.equal(e2eHookAnswer('cloudKey', packaged), undefined);
  });

  it('a dev app outside e2e never does, whatever the file says', () => {
    answer({ openFolder: '/tmp/project', cloudKey: 'not-a-real-key' });
    for (const env of [{}, { DRILLER_E2E_HOOKS: 'true' }, { DRILLER_E2E_HOOKS: '0' }]) {
      assert.equal(e2eHookAnswer('openFolder', { ...underE2e(), env }), undefined, JSON.stringify(env));
      assert.equal(e2eHookAnswer('cloudKey', { ...underE2e(), env }), undefined, JSON.stringify(env));
    }
  });
});

describe('e2e hook answers: what counts as an answer', () => {
  it('no file, or no answer for this dialog, leaves the real dialog to run', () => {
    assert.equal(e2eHookAnswer('openFolder', underE2e()), undefined, 'no file');
    answer({ saveMapAs: '/tmp/out/map.md' });
    assert.equal(e2eHookAnswer('openFolder', underE2e()), undefined, 'answers another dialog only');
  });

  it('is read when asked, so a journey can change its answer between two dialogs', () => {
    answer({ saveMapAs: '/tmp/out/first.md' });
    assert.equal(e2eHookAnswer('saveMapAs', underE2e()), '/tmp/out/first.md');
    answer({ saveMapAs: '/tmp/out/second.md' });
    assert.equal(e2eHookAnswer('saveMapAs', underE2e()), '/tmp/out/second.md');
  });

  it('a path that is not absolute, an empty key or a file that is not JSON answers nothing', () => {
    answer({ openFolder: 'relative/project', saveMapAs: '', cloudKey: '' });
    assert.equal(e2eHookAnswer('openFolder', underE2e()), undefined);
    assert.equal(e2eHookAnswer('saveMapAs', underE2e()), undefined);
    assert.equal(e2eHookAnswer('cloudKey', underE2e()), undefined);
    writeFileSync(path.join(userDataDir, E2E_HOOK_ANSWERS_FILE), '{ not json');
    assert.equal(e2eHookAnswer('openFolder', underE2e()), undefined);
    answer({ openFolder: 42 });
    assert.equal(e2eHookAnswer('openFolder', underE2e()), undefined);
  });
});

describe('e2e hooks: wiring in main (source)', () => {
  const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');
  const index = read('./index.ts');
  const backendSettings = read('./backend-settings.ts');

  it('every answer is asked for through the gated reader, with the app’s own isPackaged, env and userData', () => {
    for (const src of [index, backendSettings]) {
      assert.match(src, /e2eHookAnswer\(kind, \{ isPackaged: app\.isPackaged, env: process\.env, userDataDir: app\.getPath\('userData'\) \}\)/);
    }
  });

  it('W-085: Open a folder takes the journey’s folder before showing the picker', () => {
    const handler = /async function handleOpenFolder\(\): Promise<ProjectOpenResult> \{([\s\S]*?)\n\}/.exec(index)?.[1] ?? '';
    assert.match(handler, /const answered = e2eAnswer\('openFolder'\);\s*if \(answered !== undefined\) \{\s*return resolveOpenedFolder\(answered\);\s*\}[\s\S]*dialog\.showOpenDialog/);
  });

  it('W-148: the export saves where the journey says, and SIGWINCH starts it, only behind e2eHooksEnabled', () => {
    assert.match(index, /chooseFile: async \(defaultPath\) => \{\s*(?:\/\/[^\n]*\s*)*const answered = e2eAnswer\('saveMapAs'\);\s*if \(answered !== undefined\) \{\s*return answered;\s*\}/);
    assert.match(
      index,
      /if \(e2eHooksEnabled\(app\.isPackaged, process\.env\)\) \{\s*process\.on\('SIGUSR2', \(\) => \{[\s\S]*?\}\);\s*process\.on\('SIGWINCH', \(\) => \{\s*handleMenuExportMap\(\);\s*\}\);\s*\}/,
    );
    assert.equal(index.match(/process\.on\('SIGWINCH'/g)?.length, 1);
  });

  it('W-039: a journey’s key stands in for the stored one, for the Graph Service and for Settings’ "has a key"', () => {
    const decrypt = /export function getDecryptedCloudApiKey\(\): string \| undefined \{([\s\S]*?)\n\}/.exec(backendSettings)?.[1] ?? '';
    assert.match(decrypt, /^\s*const e2eKey = e2eAnswer\('cloudKey'\);\s*if \(e2eKey !== undefined\) \{\s*return e2eKey;\s*\}/);
    const config = /export function getBackendConfig\(\): BackendConfig \{([\s\S]*?)\n\}/.exec(backendSettings)?.[1] ?? '';
    assert.match(config, /e2eAnswer\('cloudKey'\) === undefined \? config : \{ \.\.\.config, hasCloudKey: true \}/);
  });
});
