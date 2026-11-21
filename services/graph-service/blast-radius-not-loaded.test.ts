/**
 * W-116: Blast Radius expansion answered "No project has finished indexing
 * yet." in two different situations — nothing indexed at all, and a project
 * indexed whose map has not been loaded yet. Each now says which.
 *
 * Through the real `index.ts` (`scoped-code-map-harness.ts`): the harness
 * indexes the project, and nothing fetches its map until the test does.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { fetchMap, makeFixtureProject, removeHarnessTempDirs, startIndexTs } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
let indexModule: typeof import('./index') | undefined;

after(removeHarnessTempDirs);
before(async () => {
  indexModule = await startIndexTs(PROJECT);
});

describe('W-116: why a blast radius cannot be expanded yet', () => {
  it('indexed, map not loaded yet: says that, not that nothing is indexed', () => {
    assert.deepEqual(indexModule!.computeBlastRadiusExpansionResult(PROJECT, ['w1']), {
      status: 'error',
      message: 'The project is indexed, but its map has not been loaded yet. Open it on the map, then try again.',
    });
  });

  it('once the map is loaded, the expansion runs', async () => {
    await fetchMap();
    assert.equal(indexModule!.computeBlastRadiusExpansionResult(PROJECT, ['w1']).status, 'resolved');
  });
});
