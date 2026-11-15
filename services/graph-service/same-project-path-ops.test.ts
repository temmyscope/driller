/**
 * W-067: the project-scoped operations, through the real `index.ts`
 * (`scoped-code-map-harness.ts`), asked with equivalent spellings of the open
 * project's path — a trailing separator, a symlink — answer for that project,
 * never "not the currently active project". A different folder still gets
 * that error.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { fetchMap, makeFixtureProject, makeTempDir, removeHarnessTempDirs, startIndexTs } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
const OTHER = makeFixtureProject();
const NOT_ACTIVE = 'The requested project is not the currently active project.';
let indexModule: typeof import('./index') | undefined;
let link: string;

before(async () => {
  indexModule = await startIndexTs(PROJECT);
  await fetchMap();
  link = path.join(makeTempDir('driller-project-link-'), 'project');
  symlinkSync(PROJECT, link);
});
after(removeHarnessTempDirs);

describe('W-067: the open project, however the caller spells it', () => {
  for (const [what, spelling] of [
    ['a trailing separator', () => `${PROJECT}${path.sep}`],
    ['a symlink to it', () => link],
  ] as const) {
    it(`${what}: coverage, entry points and blast radius answer for it`, () => {
      assert.ok(indexModule);
      const asked = spelling();
      assert.notEqual(indexModule.getCoverageSummaryResult(asked).status, 'error', 'coverage summary');
      assert.notDeepEqual(indexModule.computeEntryCandidatesResult(asked), { status: 'error', message: NOT_ACTIVE }, 'entry points');
      assert.notDeepEqual(indexModule.computeBlastRadiusExpansionResult(asked, ['s1']), { status: 'error', message: NOT_ACTIVE }, 'blast radius');
    });
  }

  it('a different folder is still not the active project', () => {
    assert.ok(indexModule);
    assert.deepEqual(indexModule.getCoverageSummaryResult(OTHER), { status: 'error', message: NOT_ACTIVE });
    assert.deepEqual(indexModule.computeEntryCandidatesResult(OTHER), { status: 'error', message: NOT_ACTIVE });
  });
});
