/**
 * P4-8i: the multi-journey runner's pure parts (`--report`, `--only`), the
 * journey registry's shape, the fixture variants, and the IPC counter's
 * channel → method map. No app is started.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { IpcChannels } from '../packages/ipc-contracts/src/index';
import {
  createEmptyProject,
  createMethodsFixture,
  createPlainFixture,
  createScratchDiffFixture,
  createVendorFixture,
  createSectionedFixture,
  createSevenTypesFixture,
  editFile,
  readUserDataJson,
  SCRATCH_BASE_REF,
  seedUserData,
  SEVEN_TYPE_NAMES,
  SEVEN_TYPES_BRANCH,
  WEB_SECTION_FILES,
} from './fixtureProject';
import { LANDING_LIMIT_MS, makeTempDir, removeTempDirs, TEMP_PREFIXES, type StepResult } from './harness';
import { channelToMethod, PRELOAD_SOURCE_PATH } from './ipcCounter';
import { E2E_RUN_LIMIT_MS, firstFailure, formatReport, parseCliArgs, reportDate, selectJourneys, type JourneyOutcome } from './journey';
import { JOURNEYS } from './journeys';

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(path.dirname(E2E_DIR), 'fixtures', 'path-trace-basic');
const made: string[] = [];
after(() => removeTempDirs(made));

const git = (cwd: string, args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();

describe('parseCliArgs', () => {
  it('reads --report and repeatable, comma-separated --only (lower-cased)', () => {
    assert.deepEqual(parseCliArgs([]), { report: false, only: [] });
    assert.deepEqual(parseCliArgs(['--report', '--only', 'P0-5,P4-3c', '--only=p2-1']), {
      report: true,
      only: ['p0-5', 'p4-3c', 'p2-1'],
    });
  });

  it('rejects an unknown option and a bare --only', () => {
    assert.throws(() => parseCliArgs(['--repot']), /unknown option --repot/);
    assert.throws(() => parseCliArgs(['--only']), /--only needs a row id/);
  });

  it('W-155: --bench runs the benchmark, three samples unless --samples says otherwise', () => {
    assert.deepEqual(parseCliArgs(['--bench']), { report: false, only: [], bench: { samples: 3 } });
    assert.deepEqual(parseCliArgs(['--bench', '--samples', '5']), { report: false, only: [], bench: { samples: 5 } });
    assert.deepEqual(parseCliArgs(['--samples=1', '--bench']), { report: false, only: [], bench: { samples: 1 } });
  });

  it('W-155: refuses a sample count that is not a whole number from 1, --samples without --bench, and --bench with --only', () => {
    for (const bad of ['0', '2.5', 'three', '']) {
      assert.throws(() => parseCliArgs(['--bench', `--samples=${bad}`]), /--samples needs a whole number of at least 1/);
    }
    assert.throws(() => parseCliArgs(['--samples', '2']), /--samples needs --bench/);
    assert.throws(() => parseCliArgs(['--bench', '--only', 'P0-5']), /--bench runs only the benchmark; drop --only/);
  });
});

describe('selectJourneys', () => {
  const journeys = [
    { id: 'a', rows: ['P0-5'] },
    { id: 'b', rows: ['P4-7d', 'P4-7e'] },
  ];
  it('matches a journey id or any of its row ids; empty = all', () => {
    assert.deepEqual(selectJourneys(journeys, []), journeys);
    assert.deepEqual(selectJourneys(journeys, ['p4-7e']), [journeys[1]]);
    assert.deepEqual(selectJourneys(journeys, ['a', 'p4-7d']), journeys);
  });
  it('throws on a filter value that matches nothing', () => {
    assert.throws(() => selectJourneys(journeys, ['p9-9']), /--only p9-9: no such row/);
  });
});

describe('formatReport', () => {
  const step = (name: string, ok: boolean, extra: Partial<StepResult> = {}): StepResult => ({ name, ok, ms: 10, ...extra });
  const outcome = (id: string, rows: string[], steps: StepResult[], checkFailures: string[] = []): JourneyOutcome => ({
    journey: { id, rows, title: id },
    ok: steps.every((s) => s.ok) && checkFailures.length === 0,
    ms: 12_300,
    steps,
    checkFailures,
  });

  it('prints one line per row: ✅ <date> (e2e), or ❌ with the first failing step', () => {
    const report = formatReport(
      [
        outcome('p4-7de', ['P4-7d', 'P4-7e'], [step('one', true)]),
        outcome('p0-5', ['P0-5'], [step('one', true), step('Badge', false, { error: 'reads 4' }), step('three', false, { skipped: true, error: 'not run' })]),
      ],
      '2026-10-11',
    );
    assert.deepEqual(report.split('\n'), [
      'P4-7d  ✅ 2026-10-11 (e2e)  [p4-7de, 12.3 s]',
      'P4-7e  ✅ 2026-10-11 (e2e)  [p4-7de, 12.3 s]',
      'P0-5   ❌ Badge: reads 4  [p0-5, 12.3 s]',
    ]);
  });

  it('names a failed teardown check when every step passed', () => {
    assert.equal(firstFailure(outcome('x', ['X'], [step('one', true)], ['Teardown: survivors'])), 'Teardown: survivors');
  });

  it('formats a local date', () => {
    assert.equal(reportDate(new Date(2026, 9, 1)), '2026-10-01');
  });
});

describe('JOURNEYS', () => {
  it('covers P0-3 (smoke), the 8 P4-8i row groups, FIX-7’s regressions, P5-a, the 2026-11-18 P2 pass and the later backlog items, each journey with a unique id', () => {
    assert.deepEqual(
      JOURNEYS.flatMap((j) => j.rows),
      ['P0-3', 'P0-5', 'P1-5/6', 'P2-1', 'P2-5', 'P4-3c', 'P4-4i', 'P4-7d', 'P4-7e', 'P4-7g', 'P2-4', 'P3-11/12', 'P4-7e', 'FIX-5', 'P5-f', 'P5-a', 'W-058', 'W-062', 'W-021', 'W-022', 'W-158', 'W-161', 'W-156', 'W-171', 'W-171', 'W-157', 'W-147', 'W-167', 'W-079', 'W-149', 'W-151', 'W-148', 'W-085', 'W-026', 'W-039', 'W-181', 'W-184', 'W-185', 'W-186'],
    );
    assert.equal(new Set(JOURNEYS.map((j) => j.id)).size, JOURNEYS.length);
  });

  it('starts every journey at the landing, with the 90 s landing budget', () => {
    for (const journey of JOURNEYS) {
      assert.equal(journey.steps[0]!.name, 'Landing shows "Open a folder"', journey.id);
      assert.equal(journey.steps[0]!.limitMs, LANDING_LIMIT_MS, journey.id);
    }
  });

  it('allows the whole run 15 minutes', () => {
    assert.equal(E2E_RUN_LIMIT_MS, 15 * 60_000);
  });

  it('cites its tracker row or backlog item in each journey file, and locates by role and text only, never CSS', () => {
    const dir = path.join(E2E_DIR, 'journeys');
    const files = readdirSync(dir).filter((name) => name.endsWith('.ts'));
    for (const file of files) {
      const source = readFileSync(path.join(dir, file), 'utf8');
      assert.doesNotMatch(source, /\.locator\(|\$\(|\$\$\(|querySelector|className|\bcss=/, file);
      if (file.endsWith('.e2e.ts')) assert.match(source, /tracker rows? \*\*P\d|backlog items? \*\*W-\d/, file);
    }
  });
});

describe('fixture variants', () => {
  it('createPlainFixture copies path-trace-basic with no .git', () => {
    const dir = createPlainFixture(SOURCE);
    made.push(dir);
    assert.ok(path.basename(dir).startsWith(TEMP_PREFIXES.fixture));
    assert.equal(existsSync(path.join(dir, '.git')), false);
    assert.ok(existsSync(path.join(dir, 'entry.ts')));
  });

  it('createMethodsFixture adds billing.ts and cart.go, with serviceB calling Ledger.price through a typed variable (the call shape the backend resolves), committed', () => {
    const dir = createMethodsFixture(SOURCE);
    made.push(dir);
    assert.match(readFileSync(path.join(dir, 'billing.ts'), 'utf8'), /class Ledger implements PriceSource/);
    assert.match(readFileSync(path.join(dir, 'cart.go'), 'utf8'), /func \(c \*Cart\) Total\(\) int/);
    const serviceB = readFileSync(path.join(dir, 'serviceB.ts'), 'utf8');
    assert.match(serviceB, /const ledger: Ledger = new Ledger\(\);\n {2}ledger\.price\('tea'\);\n {2}repository\(\);/);
    assert.doesNotMatch(serviceB, /Catalog/);
    assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).stdout, '', 'all committed');
  });

  it('createVendorFixture adds third_party/, extern/ and a minified bundle, with serviceA calling the vendored parse, committed', () => {
    const dir = createVendorFixture(SOURCE);
    made.push(dir);
    assert.match(readFileSync(path.join(dir, 'third_party/md/parse.ts'), 'utf8'), /return lex\(text\)\.length;/);
    assert.ok(existsSync(path.join(dir, 'third_party/md/lex.ts')));
    assert.ok(existsSync(path.join(dir, 'extern/tok/tokenize.ts')));
    assert.ok(existsSync(path.join(dir, 'public/js/chart.min.js')));
    assert.match(readFileSync(path.join(dir, 'serviceA.ts'), 'utf8'), /^import \{ parse \} from '\.\/third_party\/md\/parse';\n[^]*repository\(\);\n {2}parse\('a b'\);\n\}/);
    assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).stdout, '', 'all committed');
  });

  it('createEmptyProject is a repo with no files', () => {
    const dir = createEmptyProject();
    made.push(dir);
    assert.deepEqual(readdirSync(dir), ['.git']);
  });

  it('createSectionedFixture commits api/ (path-trace-basic) and web/', () => {
    const dir = createSectionedFixture(SOURCE);
    made.push(dir);
    assert.deepEqual(readdirSync(path.join(dir, 'api')).sort(), readdirSync(SOURCE).sort());
    assert.deepEqual(readdirSync(path.join(dir, 'web')).sort(), Object.keys(WEB_SECTION_FILES).sort());
    assert.equal(git(dir, ['status', '--porcelain']), '');
  });

  it('createScratchDiffFixture: review is one commit ahead of main, changing only entry.ts', () => {
    const dir = createScratchDiffFixture(SOURCE);
    made.push(dir);
    assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']), 'review');
    assert.equal(git(dir, ['diff', '--name-only', SCRATCH_BASE_REF, 'HEAD']), 'entry.ts');
    assert.match(readFileSync(path.join(dir, 'entry.ts'), 'utf8'), /serviceB\(\);\n {2}serviceA\(\);\n\}/);
    assert.equal(git(dir, ['status', '--porcelain']), '');
  });

  it('createSevenTypesFixture (P5-a): on main; seventypes is one commit ahead, adding a field to each of the 7 interfaces in types.ts', () => {
    const dir = createSevenTypesFixture(SOURCE);
    made.push(dir);
    assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']), SCRATCH_BASE_REF);
    assert.equal(git(dir, ['status', '--porcelain']), '');
    assert.equal(git(dir, ['diff', '--name-only', SCRATCH_BASE_REF, SEVEN_TYPES_BRANCH]), 'types.ts');
    assert.equal(git(dir, ['rev-list', '--count', `${SCRATCH_BASE_REF}..${SEVEN_TYPES_BRANCH}`]), '1');
    const added = git(dir, ['diff', '--unified=0', SCRATCH_BASE_REF, SEVEN_TYPES_BRANCH])
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'));
    assert.deepEqual(added, Array.from({ length: SEVEN_TYPE_NAMES.length }, () => '+  field3: string;'));
    const types = git(dir, ['show', `${SEVEN_TYPES_BRANCH}:types.ts`]);
    assert.deepEqual([...types.matchAll(/^export interface (\w+) \{$/gm)].map((m) => m[1]), [...SEVEN_TYPE_NAMES]);
  });

  it('editFile refuses an edit that changes nothing', () => {
    const dir = createPlainFixture(SOURCE);
    made.push(dir);
    assert.throws(() => editFile(dir, 'entry.ts', (text) => text), /unchanged/);
  });
});

describe('seedUserData (P4-8i seeds)', () => {
  it('writes extra Recent Projects, the scope allowlist and UI settings', () => {
    const userData = makeTempDir(TEMP_PREFIXES.userData);
    made.push(userData);
    seedUserData(userData, '/tmp/p', { includedPaths: ['api', 'web'], uiSettings: { a: 1 }, extraRecentProjects: ['/tmp/q'] });
    const recents = readUserDataJson(userData, 'driller-settings').recentProjects as { path: string }[];
    assert.deepEqual(recents.map((r) => r.path), ['/tmp/p', '/tmp/q']);
    assert.deepEqual(readUserDataJson(userData, 'driller-project-scope-settings'), {
      projects: { '/tmp/p': { includedPaths: ['api', 'web'] } },
    });
    assert.deepEqual(readUserDataJson(userData, 'driller-ui-settings'), { a: 1 });
    assert.deepEqual(readUserDataJson(userData, 'missing'), {});
  });
});

describe('channelToMethod', () => {
  it("maps the preload's channels to its window.driller methods", () => {
    const map = channelToMethod(readFileSync(PRELOAD_SOURCE_PATH, 'utf8'), IpcChannels as unknown as Record<string, string>);
    assert.equal(map.get(IpcChannels.blastRadiusExpand), 'expandBlastRadius');
    assert.equal(map.get(IpcChannels.codeMapGet), 'getCodeMap');
    assert.equal(map.get(IpcChannels.entryCandidatesList), 'listEntryCandidates');
    assert.equal(map.get(IpcChannels.settingsSetEntryPins), 'setEntryPins');
    assert.equal(map.get(IpcChannels.graphServiceRestart), 'restartGraphService');
  });
});
