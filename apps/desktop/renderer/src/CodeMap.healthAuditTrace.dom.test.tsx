/**
 * W-016: submitting a Path Trace from Health Audit switched to Code Map
 * BEFORE the trace resolved, so an `ambiguous`, `no-path-found` or `error`
 * outcome threw the user off the grid they were reading, with no way back but
 * the mode switcher. Now the trace runs where the user is: an outcome that is
 * not a route is shown beside the search, on the grid, and only a found route
 * takes the user to the map that draws it.
 *
 * Drives the real `CodeMap` against a fake `window.driller`; App's part —
 * switching the mode when asked — is played by `onRequestCodeMapMode`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { animatingElements, assertSameElement, cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { PathTraceResult } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import type { CodeMapMode } from './codeMapTypes';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;

const ROUTE: PathTraceResult = {
  status: 'found',
  path: [N.handleRequest.id, N.serviceA.id, N.repository.id],
  parents: Object.assign(Object.create(null) as Record<string, string | null>, {
    [N.handleRequest.id]: null,
    [N.serviceA.id]: N.handleRequest.id,
    [N.repository.id]: N.serviceA.id,
  }),
  depths: Object.assign(Object.create(null) as Record<string, number>, {
    [N.handleRequest.id]: 0,
    [N.serviceA.id]: 1,
    [N.repository.id]: 2,
  }),
};

/** Mounts CodeMap in Health Audit; its request to show Code Map re-renders it in Code Map, as App does. */
function mountInHealthAudit(
  tracePath: () => Promise<PathTraceResult>,
  startIn: CodeMapMode = 'healthAudit',
): { switches: () => number; showMode: (mode: CodeMapMode) => void } {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
    tracePath,
    logDiagnosticEvent: async () => undefined,
  }).install();
  let switches = 0;
  let view: ReturnType<typeof render> | null = null;
  const props = (mode: CodeMapMode): CodeMapProps => ({
    projectPath: FIXTURE_PROJECT_PATH,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode,
    onRequestCodeMapMode: () => {
      switches += 1;
      view?.rerender(<CodeMap {...props('codeMap')} />);
    },
    graphServiceAvailable: true,
    dataVersion: 0,
    onMapState: () => {},
    onDiffScopeSynced: () => {},
    onOpenSettings: () => {},
    onReindex: async () => true,
    onSwitchSection: () => {},
  });
  view = render(<CodeMap {...props(startIn)} />);
  return { switches: () => switches, showMode: (mode) => view?.rerender(<CodeMap {...props(mode)} />) };
}

const grid = () => document.querySelector('.code-map__health-grid');

/** Lets the map's own async work (entry pins, folded-kinds setting) land inside `act`. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

async function trace(query: string): Promise<void> {
  const input = await screen.findByRole('textbox', { name: 'Path Trace query' }, FIND);
  fireEvent.change(input, { target: { value: query } });
  // The stubbed trace resolves within a microtask of the click: let it land inside `act`.
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^(Trace|Searching…)$/ }));
  });
}

describe('W-016: a Path Trace submitted from Health Audit', () => {
  it('no path found: the user stays on the grid, told so beside the search', BUDGET, async () => {
    const { switches } = mountInHealthAudit(async () => ({ status: 'no-path-found' }));
    await waitFor(() => assert.ok(grid(), 'the grid is shown'), FIND);
    await trace('nothingCallsThis');
    await screen.findByText(/No path found/i, {}, FIND);
    assert.ok(grid(), 'still on the grid');
    assert.equal(switches(), 0, 'never taken off it');
    await settle();
  });

  it('an error: the user stays on the grid, told so', BUDGET, async () => {
    const { switches } = mountInHealthAudit(async () => {
      throw new Error('trace failed (test)');
    });
    await waitFor(() => assert.ok(grid()), FIND);
    await trace('handleRequest');
    await screen.findByText(/trace failed \(test\)/, {}, FIND);
    assert.ok(grid());
    assert.equal(switches(), 0);
  });

  it('ambiguous: the candidates are listed on the grid; picking one that routes shows it on the map', BUDGET, async () => {
    let calls = 0;
    const { switches } = mountInHealthAudit(async () => {
      calls += 1;
      return calls === 1
        ? { status: 'ambiguous', candidates: [{ id: N.handleRequest.id, name: N.handleRequest.name }, { id: N.helperA.id, name: N.helperA.name }] }
        : ROUTE;
    });
    await waitFor(() => assert.ok(grid()), FIND);
    await trace('h');
    const candidates = await waitFor(() => screen.getByRole('region', { name: /Multiple matches/ }), FIND);
    assert.ok(grid(), 'still on the grid while the user chooses');
    assert.equal(switches(), 0);
    await act(async () => {
      fireEvent.click(within(candidates).getAllByRole('button').find((button) => button.classList.contains('code-map__path-trace-candidate'))!);
    });
    await waitFor(() => assert.equal(switches(), 1, 'the found route is shown on the map'), FIND);
    await settle();
  });

  it('found: the switch to the map comes only once the route is found', BUDGET, async () => {
    let release!: () => void;
    const { switches } = mountInHealthAudit(
      () =>
        new Promise<PathTraceResult>((resolve) => {
          release = () => resolve(ROUTE);
        }),
    );
    await waitFor(() => assert.ok(grid()), FIND);
    await trace('handleRequest');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(switches(), 0, 'not before the trace resolves');
    assert.ok(grid());

    await act(async () => {
      release();
    });
    await waitFor(() => assert.equal(switches(), 1), FIND);
    await waitFor(() => {
      resizeObservers.resizeAll(elementSize.width, elementSize.height);
      assert.ok(document.querySelector('.react-flow__node.code-map__path-highlight'), 'the route is drawn on the map');
    }, FIND);
  });
});

/**
 * W-017: the grid giving way to the canvas is a whole-surface change; for a
 * screen-reader user nothing said it happened and focus stayed where the
 * search was. Now it is said, and focus lands on the route's first card.
 */
describe('W-017: the map that replaces the grid is announced and focused', () => {
  it('a found route: a polite status names it, and focus is on its first card', BUDGET, async () => {
    let release!: () => void;
    mountInHealthAudit(
      () =>
        new Promise<PathTraceResult>((resolve) => {
          release = () => resolve(ROUTE);
        }),
    );
    await waitFor(() => assert.ok(grid()), FIND);
    await trace('handleRequest');
    await act(async () => {
      release();
    });
    await waitFor(() => {
      resizeObservers.resizeAll(elementSize.width, elementSize.height);
      const status = [...document.querySelectorAll('[role="status"]')].find((region) => /Path found/.test(region.textContent ?? ''));
      assert.ok(status, 'a status region says the route is shown');
      assert.match(status.textContent ?? '', /3 Nodes, from handleRequest to repository/);
      assertSameElement(
        document.activeElement,
        document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(N.handleRequest.id)}"] .code-map__node-open`),
        'focus is on the route’s first card',
      );
    }, FIND);
    await settle();
  });
});

/**
 * W-127: the call tree is the map's (`surfaces.pathTraceResult`); the
 * notices a trace can end in are shown wherever the search is
 * (`surfaces.pathTraceOutcome`). A route traced on the map and still showing
 * must not follow the user onto the Health Audit grid.
 */
describe('W-127: a route traced on the map stays on the map', () => {
  it('switching to Health Audit with a call tree showing leaves it off the grid', BUDGET, async () => {
    const { showMode } = mountInHealthAudit(async () => ROUTE, 'codeMap');
    await trace('handleRequest');
    await waitFor(() => assert.ok(document.querySelector('[role="region"][aria-label="Call tree"]'), 'the call tree on the map'), FIND);
    // The route's fit animation runs to its end first, as a user's would
    // before they reach for the mode switcher.
    await waitFor(() => assert.equal(animatingElements().length, 0, 'the view is still moving'), FIND);

    await act(async () => {
      showMode('healthAudit');
    });
    await waitFor(() => assert.ok(grid()), FIND);
    assert.equal(document.querySelector('[role="region"][aria-label="Call tree"]'), null, 'the call tree followed onto the grid');
  });
});
