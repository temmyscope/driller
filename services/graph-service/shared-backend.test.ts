/**
 * W-083 (founder decision 2026-11-13): an index driller made through a
 * codebase-memory-mcp the user already runs lives in that daemon's store,
 * shared with their other tools — so the `indexed` status says so, for the
 * status line to show. Through the real `index.ts`
 * (`scoped-code-map-harness.ts`); its stub `indexRepository` reports an
 * attached index when `__harnessIndexAttached` is set.
 *
 * Nothing on `index.ts`'s import graph is imported statically here: the
 * harness's module hooks must be registered before it first loads.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';

import { index, makeFixtureProject, posted, removeHarnessTempDirs, startIndexTs } from './scoped-code-map-harness';

const PROJECT = makeFixtureProject();
const harness = globalThis as { __harnessIndexAttached?: boolean };

/** The `indexed` status posted by the index run `run` starts. */
async function indexedStatusOf(run: () => Promise<void>) {
  const from = posted.length;
  await run();
  const status = posted.slice(from).find((message) => message.type === undefined && message.state === 'indexed');
  assert.ok(status, 'the index finished');
  return status;
}

before(async () => {
  await startIndexTs(PROJECT);
});
afterEach(() => {
  harness.__harnessIndexAttached = undefined;
});
after(removeHarnessTempDirs);

describe('W-083: the indexed status says when the index is shared', () => {
  it('through the backend the user already runs: sharedBackend', { timeout: 20_000 }, async () => {
    harness.__harnessIndexAttached = true;
    const status = await indexedStatusOf(() => index(PROJECT));
    assert.equal(status.sharedBackend, true);
  });

  it("through driller's own: nothing of the kind", { timeout: 20_000 }, async () => {
    const status = await indexedStatusOf(() => index(PROJECT));
    assert.equal('sharedBackend' in status, false);
  });
});
