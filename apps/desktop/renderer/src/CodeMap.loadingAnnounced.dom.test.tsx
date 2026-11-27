/**
 * W-178: VoiceOver never said "Loading Code Map…". Heard in the 2026-11-27
 * VoiceOver pass (W-152), on a small project and on driller's own map, which
 * takes seconds to load. The `role="status"` box came into the page already
 * holding the text, and a screen reader announces only a change to a live
 * region it already knew about — so a box born with its words is silent.
 *
 * The box is now on the page, empty, before the words arrive in it.
 *
 * Drives the real `CodeMap` against a fake `window.driller` whose map never
 * arrives, so the load stays in progress.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { render, screen, waitFor } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_PROJECT_PATH, pathTraceBasicListing } from './test/mapFixture';
import { TIME_SCALE } from './test/timeScale';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * TIME_SCALE };
const FIND = { timeout: 1_500 * TIME_SCALE };

function mountWhileLoading(): void {
  createFakeDrillerApi({
    getCodeMap: () => new Promise(() => {}),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
  }).install();
  const noop = () => {};
  const props: CodeMapProps = {
    projectPath: FIXTURE_PROJECT_PATH,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode: 'codeMap',
    onRequestCodeMapMode: noop,
    graphServiceAvailable: true,
    dataVersion: 0,
    onMapState: noop,
    onDiffScopeSynced: noop,
    onOpenSettings: noop,
    onReindex: async () => true,
    onSwitchSection: noop,
  };
  render(<CodeMap {...props} />);
}

describe('W-178: opening a project with a screen reader on', () => {
  it('says "Loading Code Map…" in a status region that was already on the page, empty, before the words arrived', BUDGET, async () => {
    mountWhileLoading();
    const atFirstPaint = new Map(screen.queryAllByRole('status').map((region) => [region, region.textContent ?? '']));

    const spoken = await waitFor(() => screen.getByText('Loading Code Map…'), FIND);
    const region = spoken.closest<HTMLElement>('[role="status"]');
    assert.ok(region, '"Loading Code Map…" is inside a status region');
    assert.ok(atFirstPaint.has(region), 'that region was on the page from the first paint');
    assert.equal(atFirstPaint.get(region), '', 'and it was empty then, so the words arriving are a change to announce');
  });
});
