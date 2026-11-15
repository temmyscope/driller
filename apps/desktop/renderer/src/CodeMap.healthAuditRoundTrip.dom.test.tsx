/**
 * W-024: every Code Map → Health Audit → Code Map round trip unmounted and
 * remounted the canvas, and the remount owed a "first" fit, so the user's pan
 * and zoom reset to the whole-map fit. Health Audit still replaces the canvas
 * (it renders a different surface), but the view the user left is now the
 * view they come back to.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { animatingElements, cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { CodeMapMode } from './codeMapTypes';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };

function props(mode: CodeMapMode, projectPath = FIXTURE_PROJECT_PATH): CodeMapProps {
  const noop = () => {};
  return {
    projectPath,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode,
    onRequestCodeMapMode: noop,
    graphServiceAvailable: true,
    dataVersion: 0,
    onMapState: noop,
    onDiffScopeSynced: noop,
    onOpenSettings: noop,
    onReindex: async () => true,
    onSwitchSection: noop,
  };
}

const measure = () => resizeObservers.resizeAll(elementSize.width, elementSize.height);
const viewport = () => document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '';
const canvasShown = () => {
  const pane = document.querySelector<HTMLElement>('.react-flow');
  return pane !== null && pane.style.visibility !== 'hidden';
};

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  });
  await waitFor(() => assert.equal(animatingElements().length, 0, 'the viewport is still animating'), FIND);
}

async function canvasReady(): Promise<string> {
  return waitFor(() => {
    measure();
    assert.ok(canvasShown(), 'the canvas is shown');
    assert.ok(document.querySelector('.react-flow__node[data-id]'), 'cards are drawn');
    const transform = viewport();
    assert.notEqual(transform, '', 'the viewport is set');
    return transform;
  }, FIND);
}

describe('W-024: a Health Audit round trip keeps the view the user left', () => {
  it('a zoomed view is the view the user returns to', BUDGET, async () => {
    createFakeDrillerApi({
      getCodeMap: async () => pathTraceBasicMap(),
      getShowFoldedKinds: async () => false,
      getEntryPins: async () => [],
      listEntryCandidates: async () => pathTraceBasicListing(),
    }).install();
    const view = render(<CodeMap {...props('codeMap')} />);
    await canvasReady();
    await settle();
    const fitted = viewport();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom In' }));
    await settle();
    const zoomed = viewport();
    assert.notEqual(zoomed, fitted, 'the user zoomed');

    view.rerender(<CodeMap {...props('healthAudit')} />);
    await waitFor(() => assert.equal(document.querySelector('.react-flow'), null, 'Health Audit replaces the canvas'), FIND);
    view.rerender(<CodeMap {...props('codeMap')} />);
    await canvasReady();
    await settle();

    assert.equal(viewport(), zoomed, 'not reset to the whole-map fit');
  });

  it('another project opened meanwhile: its own whole-map fit, never the old project’s view', BUDGET, async () => {
    createFakeDrillerApi({
      getCodeMap: async () => pathTraceBasicMap(),
      getShowFoldedKinds: async () => false,
      getEntryPins: async () => [],
      listEntryCandidates: async () => pathTraceBasicListing(),
    }).install();
    const view = render(<CodeMap {...props('codeMap')} />);
    await canvasReady();
    await settle();
    const fitted = viewport();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom In' }));
    await settle();
    assert.notEqual(viewport(), fitted);

    view.rerender(<CodeMap {...props('healthAudit')} />);
    await waitFor(() => assert.equal(document.querySelector('.react-flow'), null), FIND);
    // Another project (the same fixture map, so its fit is the same fit) loads while on the grid.
    view.rerender(<CodeMap {...props('healthAudit', '/fixture/another-project')} />);
    await waitFor(() => assert.ok(document.querySelector('.code-map__health-grid'), 'the grid is back'), FIND);
    view.rerender(<CodeMap {...props('codeMap', '/fixture/another-project')} />);
    await canvasReady();
    await settle();

    assert.equal(viewport(), fitted, 'the new map gets its own fit');
  });
});
