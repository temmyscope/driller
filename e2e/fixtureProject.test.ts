/**
 * P4-8h: the e2e fixture project (a temp git copy of path-trace-basic) and
 * the userData seed, plus the smoke journey's shape. No app is started.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { e2eHookAnswer } from '../apps/desktop/main/e2e-hooks';
import { MIN_NODES_TO_PARTITION } from '../apps/desktop/renderer/src/communities';
import { attachPackageUses, type PackageUsesNode } from '../services/graph-service/package-uses';
import {
  COMMUNITY_FOLDERS,
  createCommunitiesFixture,
  createFixtureProject,
  createLongModuleFixture,
  createPackagesFixture,
  isolatedGitEnv,
  LONG_MODULE_DIR,
  LONG_MODULE_LENGTH,
  readRecentProjects,
  seedUserData,
  SEEDED_LAST_OPENED_AT,
  writeHookAnswers,
} from './fixtureProject';
import { LANDING_LIMIT_MS, makeTempDir, removeTempDirs, TEMP_PREFIXES } from './harness';
import { HANDLE_REQUEST_CALL_TREE, smokeJourney } from './smoke.e2e';

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(path.dirname(E2E_DIR), 'fixtures', 'path-trace-basic');

const made: string[] = [];
after(() => removeTempDirs(made));

describe('createFixtureProject', () => {
  it('copies path-trace-basic into a fresh driller-e2e-fixture-* git repo with one commit', () => {
    const dir = createFixtureProject(SOURCE);
    made.push(dir);
    assert.ok(path.basename(dir).startsWith(TEMP_PREFIXES.fixture));
    const sourceFiles = readdirSync(SOURCE).sort();
    assert.deepEqual(
      readdirSync(dir)
        .filter((name) => name !== '.git')
        .sort(),
      sourceFiles,
    );
    assert.ok(sourceFiles.includes('entry.ts'));
    assert.equal(readFileSync(path.join(dir, 'entry.ts'), 'utf8'), readFileSync(path.join(SOURCE, 'entry.ts'), 'utf8'));
    const head = spawnSync('git', ['log', '--format=%an %s'], { cwd: dir, encoding: 'utf8' });
    assert.equal(head.stdout.trim(), 'driller-e2e driller e2e fixture');
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    assert.equal(status.stdout, '', 'every file committed');
    // The checked-in fixture itself is untouched (no nested .git).
    assert.equal(existsSync(path.join(SOURCE, '.git')), false);
  });
});

describe("isolatedGitEnv: git that ignores the developer's own config, on every platform", () => {
  // W-155's first Windows run: every sample failed before the app started,
  // "unable to access '\\.\nul'". The global config was os.devNull, which Git
  // for Windows cannot open as a file.
  it('points git at an empty global config that is a real file, not the null device', () => {
    const env = isolatedGitEnv();
    const config = env.GIT_CONFIG_GLOBAL;
    assert.ok(config !== undefined && config !== os.devNull, 'not the null device, which Git for Windows cannot open');
    assert.ok(statSync(config).isFile(), `${config} is a file`);
    assert.equal(readFileSync(config, 'utf8'), '', 'and it is empty');
    assert.equal(env.GIT_CONFIG_NOSYSTEM, '1', 'the system config is skipped too');
  });

  it('lets git read that global config and find nothing in it', () => {
    const result = spawnSync('git', ['config', '--global', '--list'], { encoding: 'utf8', env: isolatedGitEnv() });
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, '', "none of the developer's settings leak in");
  });
});

describe('seedUserData', () => {
  it("lists the fixture in Recent Projects in main's driller-settings shape and selects cloud with no key", () => {
    const userData = makeTempDir(TEMP_PREFIXES.userData);
    made.push(userData);
    const project = '/tmp/driller-e2e-fixture-abc';
    const seeded = seedUserData(userData, project);
    assert.deepEqual(seeded, { path: project, name: 'driller-e2e-fixture-abc', lastOpenedAt: SEEDED_LAST_OPENED_AT });
    assert.deepEqual(JSON.parse(readFileSync(path.join(userData, 'driller-settings.json'), 'utf8')), {
      recentProjects: [seeded],
    });
    assert.deepEqual(JSON.parse(readFileSync(path.join(userData, 'driller-backend-settings.json'), 'utf8')), {
      activeBackend: 'cloud',
    });
    assert.deepEqual(readRecentProjects(userData), [seeded]);
    assert.deepEqual(readdirSync(userData).sort(), ['driller-backend-settings.json', 'driller-settings.json']);
  });

  it('reads an unexpected shape as an empty list', () => {
    const userData = makeTempDir(TEMP_PREFIXES.userData);
    made.push(userData);
    writeFileSync(path.join(userData, 'driller-settings.json'), JSON.stringify({ recentProjects: 'nope' }));
    assert.deepEqual(readRecentProjects(userData), []);
  });
});

describe('seedUserData: W-085, a project driller knows that fell off Recent', () => {
  it('remembers the project as opened before, lists ten others in Recent, and leaves it out of them', () => {
    const userData = makeTempDir(TEMP_PREFIXES.userData);
    made.push(userData);
    const project = '/tmp/driller-e2e-fixture-worn';
    const others = Array.from({ length: 10 }, (_, i) => `/tmp/driller-e2e-fixture-other${i}`);
    const seeded = seedUserData(userData, project, { knownProjects: [project], listInRecent: false, extraRecentProjects: others });
    assert.equal(seeded.name, 'driller-e2e-fixture-worn', 'the journey still knows its project by name');
    const settings = JSON.parse(readFileSync(path.join(userData, 'driller-settings.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(settings.knownProjects, [project]);
    assert.deepEqual(
      readRecentProjects(userData).map((entry) => entry.path),
      others,
    );
  });
});

describe('the e2e hook answers a journey gives main', () => {
  const underE2e = (userDataDir: string) => ({ isPackaged: false, env: { DRILLER_E2E_HOOKS: '1' }, userDataDir });

  it('a seeded answer is what main reads under the harness (and only there)', () => {
    const userData = makeTempDir(TEMP_PREFIXES.userData);
    made.push(userData);
    seedUserData(userData, '/tmp/driller-e2e-fixture-abc', { hookAnswers: { cloudKey: 'e2e-not-a-key' } });
    assert.equal(e2eHookAnswer('cloudKey', underE2e(userData)), 'e2e-not-a-key');
    assert.equal(e2eHookAnswer('cloudKey', { ...underE2e(userData), isPackaged: true }), undefined);
  });

  it('writeHookAnswers sets the answers given and keeps the others', () => {
    const userData = makeTempDir(TEMP_PREFIXES.userData);
    made.push(userData);
    writeHookAnswers(userData, { saveMapAs: '/tmp/out/first.md', cloudKey: 'e2e-not-a-key' });
    writeHookAnswers(userData, { saveMapAs: '/tmp/out/second.md' });
    assert.equal(e2eHookAnswer('saveMapAs', underE2e(userData)), '/tmp/out/second.md');
    assert.equal(e2eHookAnswer('cloudKey', underE2e(userData)), 'e2e-not-a-key');
    assert.equal(e2eHookAnswer('openFolder', underE2e(userData)), undefined);
  });
});

describe('createCommunitiesFixture (W-026: a map big enough to group)', () => {
  it('holds more functions than the community floor, in folders whose calls never leave the folder', () => {
    const dir = createCommunitiesFixture();
    made.push(dir);
    assert.ok(path.basename(dir).startsWith(TEMP_PREFIXES.fixture));
    assert.ok(COMMUNITY_FOLDERS.length > 1, 'more than one community to group');
    const declaredIn = new Map<string, string[]>();
    let total = 0;
    for (const folder of COMMUNITY_FOLDERS) {
      const source = readdirSync(path.join(dir, folder))
        .map((name) => readFileSync(path.join(dir, folder, name), 'utf8'))
        .join('\n');
      const declared = [...source.matchAll(/export function (\w+)/g)].map((match) => match[1]!);
      declaredIn.set(folder, declared);
      total += declared.length;
      for (let index = 0; index < declared.length - 1; index += 1) {
        assert.match(source, new RegExp(`\\b${declared[index + 1]}\\(`), `${declared[index]} calls ${declared[index + 1]}`);
      }
    }
    assert.ok(total >= MIN_NODES_TO_PARTITION, `${total} functions, the floor is ${MIN_NODES_TO_PARTITION}`);
    for (const [folder, declared] of declaredIn) {
      const source = readdirSync(path.join(dir, folder))
        .map((name) => readFileSync(path.join(dir, folder, name), 'utf8'))
        .join('\n');
      for (const [other, names] of declaredIn) {
        if (other === folder) continue;
        for (const name of names) assert.doesNotMatch(source, new RegExp(`\\b${name}\\b`), `${folder} never mentions ${other}'s ${name}`);
      }
      assert.ok(declared.length > 1);
    }
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    assert.equal(status.stdout, '', 'every file committed');
  });
});

describe('smokeJourney', () => {
  it('walks landing → Recent Projects → map → Path Trace → Close project, then (P5-g) the minimum-size resize, in that order', () => {
    const names = smokeJourney.map((step) => step.name);
    assert.deepEqual(names, [
      'Landing shows "Open a folder"',
      'Recent Projects lists the fixture',
      'Open the fixture from Recent Projects',
      'The map shows a fixture card (handleRequest)',
      'Main wrote the temp userData, not the real one',
      'Path Trace "handleRequest" highlights its path',
      'Close project → Recent Projects, focus on "Open a folder"',
      'The window clamps a 400×300 resize to its 640×480 minimum',
    ]);
    assert.equal(smokeJourney[0]!.limitMs, LANDING_LIMIT_MS);
  });

  it("expects the README's handleRequest call tree", () => {
    const readme = readFileSync(path.join(SOURCE, 'README.md'), 'utf8');
    for (const name of HANDLE_REQUEST_CALL_TREE) assert.match(readme, new RegExp(`\\b${name}\\b`));
  });

  it('locates by role and text only, never CSS', () => {
    const source = readFileSync(path.join(E2E_DIR, 'smoke.e2e.ts'), 'utf8');
    assert.doesNotMatch(source, /\.locator\(|\$\(|\$\$\(|querySelector|className|\bcss=/);
  });
});

describe('createLongModuleFixture (W-157: a Health Audit card over the 8-row cap)', () => {
  it('adds one folder whose functions call each other in a chain, all committed, beside path-trace-basic', () => {
    const dir = createLongModuleFixture(SOURCE);
    made.push(dir);
    assert.ok(path.basename(dir).startsWith(TEMP_PREFIXES.fixture));
    assert.ok(existsSync(path.join(dir, 'entry.ts')), 'path-trace-basic is still the project');
    const source = readdirSync(path.join(dir, LONG_MODULE_DIR))
      .map((name) => readFileSync(path.join(dir, LONG_MODULE_DIR, name), 'utf8'))
      .join('\n');
    const declared = [...source.matchAll(/export function (\w+)/g)].map((match) => match[1]);
    assert.ok(LONG_MODULE_LENGTH > 8, 'more Nodes than a card shows');
    assert.equal(declared.length, LONG_MODULE_LENGTH);
    // Every function but the last calls the next, so each one reaches others.
    for (let index = 0; index < declared.length - 1; index += 1) {
      assert.match(source, new RegExp(`\\b${declared[index + 1]}\\(`), `${declared[index]} calls ${declared[index + 1]}`);
    }
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    assert.equal(status.stdout, '', 'every file committed');
  });
});

describe('createPackagesFixture (W-186)', () => {
  it('holds what the journey expects driller to read: three package uses, a broken file, and a function that uses none', async () => {
    const dir = createPackagesFixture(SOURCE);
    made.push(dir);
    const place = (name: string, file: string): PackageUsesNode => {
      const lines = readFileSync(path.join(dir, file), 'utf8').split('\n');
      const start = lines.findIndex((line) => line.startsWith(`export function ${name}(`));
      return { id: name, name, file, startLine: start + 1, endLine: lines.indexOf('}', start) + 1 };
    };
    const nodes = await attachPackageUses(
      [place('serviceA', 'serviceA.ts'), place('legacy', 'legacy.ts'), place('repository', 'repository.ts')],
      dir,
    );
    assert.deepEqual(
      nodes.map((node) => [node.name, node.packageUses?.map((use) => `${use.name} ${use.from}`), node.packageUsesUnread]),
      [
        ['serviceA', ['rf node:fs/promises', 'parse vendor/md/parse', 'z zod'], undefined],
        ['legacy', undefined, 'syntax-error'],
        ['repository', undefined, undefined],
      ],
    );
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    assert.equal(status.stdout, '', 'every file committed');
  });
});
