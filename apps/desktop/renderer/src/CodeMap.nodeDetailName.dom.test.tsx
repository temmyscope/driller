/**
 * W-109: two Nodes with the same name — `helper` in utilA.ts and in
 * utilB.ts — opened two Node detail dialogs with the same accessible name and
 * the same header, so a screen-reader user could not tell which was open.
 * When the name is not unique on the map, the dialog's name and header carry
 * the file; a unique name stays as it was.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { waitForShown } from './test/canvasShown';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;

function mount(): void {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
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

/** Opens Node detail from the card of the Node with `id`; returns the dialog. */
async function openDetail(id: string): Promise<HTMLElement> {
  const card = await waitForShown(() => {
    const found = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] [role="button"][aria-label$="open Node detail"]`);
    assert.ok(found, `the card for ${id}`);
    return found;
  }, FIND.timeout);
  await act(async () => {
    fireEvent.click(card);
  });
  return screen.getByRole('dialog', { name: /^Node detail: / });
}

describe('W-109: Node detail for a name two Nodes share', () => {
  it('each helper’s dialog is named with its own file, and its header shows it', BUDGET, async () => {
    mount();
    const a = await openDetail(N.helperA.id);
    assert.equal(a.getAttribute('aria-label'), 'Node detail: helper (utilA.ts)');
    assert.equal(a.querySelector('.code-map__node-detail-module')?.textContent, 'utilA.ts', 'the header names the file');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /close/ }));
    });
    const b = await openDetail(N.helperB.id);
    assert.equal(b.getAttribute('aria-label'), 'Node detail: helper (utilB.ts)');
  });

  it('a name only one Node has keeps the plain name', BUDGET, async () => {
    mount();
    const dialog = await openDetail(N.serviceA.id);
    assert.equal(dialog.getAttribute('aria-label'), 'Node detail: serviceA');
  });
});
