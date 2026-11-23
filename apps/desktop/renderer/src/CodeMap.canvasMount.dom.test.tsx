/**
 * W-079: React Flow hands over its instance (`onInit`) on a timer after the
 * canvas mounts, not with the mount. The canvas was hidden from `onInit` until
 * its first fit landed — so between mount and `onInit` it was visible, at
 * React Flow's default viewport (zoom 1 at the origin), the exact view the
 * first fit exists to keep off screen. The canvas is now hidden from the
 * moment it mounts.
 *
 * Observed with a MutationObserver, whose callback runs as the canvas enters
 * the DOM — before any timer, so before `onInit`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, render, waitFor } from '@testing-library/react';

import { CodeMap } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_PROJECT_PATH, sectionedMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };

describe('W-079: the canvas is hidden from the moment it mounts until its first fit', () => {
  it('never shows React Flow’s default view before the first fit', BUDGET, async () => {
    createFakeDrillerApi({
      getCodeMap: async () => sectionedMap(null),
      getShowFoldedKinds: async () => false,
      getEntryPins: async () => [],
      listEntryCandidates: async () => ({ status: 'none' as const }),
    }).install();

    let visibilityOnMount: string | undefined;
    const watcher = new MutationObserver(() => {
      const canvas = document.querySelector<HTMLElement>('.react-flow');
      if (canvas !== null && visibilityOnMount === undefined) {
        visibilityOnMount = canvas.style.visibility;
      }
    });
    watcher.observe(document.body, { childList: true, subtree: true });

    const noop = () => {};
    render(
      <CodeMap
        projectPath={FIXTURE_PROJECT_PATH}
        noSummaryBackendAvailable={false}
        cloudSelectedNoKey={false}
        mode="codeMap"
        onRequestCodeMapMode={noop}
        graphServiceAvailable
        dataVersion={0}
        onMapState={noop}
        onDiffScopeSynced={noop}
        onOpenSettings={noop}
        onReindex={async () => true}
        onSwitchSection={noop}
      />,
    );
    await waitFor(() => assert.notEqual(visibilityOnMount, undefined, 'the canvas mounted'), FIND);
    watcher.disconnect();
    assert.equal(visibilityOnMount, 'hidden', 'hidden as it mounts, before onInit');

    // And it does show, once the first fit lands.
    await waitFor(() => {
      act(() => resizeObservers.resizeAll(elementSize.width, elementSize.height));
      assert.equal(document.querySelector<HTMLElement>('.react-flow')?.style.visibility, '');
    }, FIND);
  });
});
