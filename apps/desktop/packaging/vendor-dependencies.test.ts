/**
 * W-117: the packaged app's dependency vendoring. npm workspaces hoist every
 * dependency to the repository root, so `apps/desktop` has no node_modules
 * of its own and @electron/packager would ship none; the vendoring walk
 * copies the runtime externals' dependency closure into the packaged app.
 * Twice it shipped an app that crashed at runtime (a missing hoisted
 * dependency of a nested override; scoped packages skipped as "nested").
 *
 * Run against a temporary workspace laid out the way npm lays one out.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { vendorExternalDependencies } from './vendor-dependencies';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function pkg(dir: string, name: string, deps: Record<string, string> = {}, optional: Record<string, string> = {}): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', dependencies: deps, optionalDependencies: optional }));
  writeFileSync(path.join(dir, 'index.js'), `module.exports = ${JSON.stringify(name)};`);
}

/**
 * A hoisted workspace: `apps/desktop` (no node_modules), and at the root
 * - `engine` (an external) depending on `logger`, `@native/mac` (installed)
 *   and `@native/win` (optional, not installed on this machine);
 * - `logger` with its own nested override `colors@2`, which depends on the
 *   hoisted `tiny`;
 * - the hoisted `colors@1` that something else uses;
 * - `backend` (an external) with no dependencies.
 */
function workspace(): { root: string; desktop: string; build: string } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'driller-vendor-'));
  made.push(root);
  const nm = path.join(root, 'node_modules');
  pkg(path.join(nm, 'engine'), 'engine', { logger: '1' }, { '@native/mac': '1', '@native/win': '1' });
  pkg(path.join(nm, 'logger'), 'logger', { colors: '2' });
  pkg(path.join(nm, 'logger', 'node_modules', 'colors'), 'colors-v2', { tiny: '1' });
  pkg(path.join(nm, 'colors'), 'colors-v1');
  pkg(path.join(nm, 'tiny'), 'tiny');
  pkg(path.join(nm, '@native', 'mac'), '@native/mac');
  pkg(path.join(nm, 'backend'), 'backend');
  pkg(path.join(nm, 'unrelated'), 'unrelated');
  const desktop = path.join(root, 'apps', 'desktop');
  mkdirSync(desktop, { recursive: true });
  writeFileSync(path.join(desktop, 'package.json'), '{"name":"@driller/desktop"}');
  const build = path.join(root, 'out', 'app');
  mkdirSync(build, { recursive: true });
  return { root, desktop, build };
}

const nameAt = (dir: string) => (JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name: string }).name;

describe('W-117: vendoring the runtime externals into a packaged app', () => {
  it('copies each external and its whole dependency closure, and nothing else', () => {
    const { desktop, build } = workspace();
    vendorExternalDependencies(build, ['engine', 'backend'], desktop);
    const nm = path.join(build, 'node_modules');
    for (const name of ['engine', 'backend', 'logger', 'tiny', '@native/mac']) {
      assert.ok(existsSync(path.join(nm, name, 'package.json')), `${name} is vendored`);
    }
    assert.ok(!existsSync(path.join(nm, 'unrelated')), 'a package nothing depends on is not');
  });

  it('a nested override stays nested inside its parent, and the hoisted version of the same name is not shadowed by it', () => {
    const { desktop, build } = workspace();
    vendorExternalDependencies(build, ['engine'], desktop);
    const nm = path.join(build, 'node_modules');
    assert.equal(nameAt(path.join(nm, 'logger', 'node_modules', 'colors')), 'colors-v2');
    assert.ok(!existsSync(path.join(nm, 'colors')), 'colors@1 is not needed, and colors@2 is not hoisted over it');
  });

  it('a hoisted dependency of a nested override is still vendored (the yoctocolors crash)', () => {
    const { desktop, build } = workspace();
    vendorExternalDependencies(build, ['engine'], desktop);
    assert.equal(nameAt(path.join(build, 'node_modules', 'tiny')), 'tiny');
  });

  it('a scoped package is vendored at node_modules/@scope/name, not mistaken for nested', () => {
    const { desktop, build } = workspace();
    vendorExternalDependencies(build, ['engine'], desktop);
    assert.equal(nameAt(path.join(build, 'node_modules', '@native', 'mac')), '@native/mac');
  });

  it('an optional dependency for another platform, not installed here, is skipped without failing', () => {
    const { desktop, build } = workspace();
    vendorExternalDependencies(build, ['engine'], desktop);
    assert.ok(!existsSync(path.join(build, 'node_modules', '@native', 'win')));
  });

  it('a repeat run starts clean: a package dropped from the closure does not linger from the last build', () => {
    const { desktop, build } = workspace();
    vendorExternalDependencies(build, ['engine', 'backend'], desktop);
    vendorExternalDependencies(build, ['engine'], desktop);
    assert.ok(!existsSync(path.join(build, 'node_modules', 'backend')));
  });

  it('an external that is not installed at all fails the build, naming it', () => {
    const { desktop, build } = workspace();
    assert.throws(() => vendorExternalDependencies(build, ['missing-engine'], desktop), /missing-engine/);
  });
});
