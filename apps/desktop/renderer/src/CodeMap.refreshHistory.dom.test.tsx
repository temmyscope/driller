/**
 * W-061: a refresh after a re-index keeps Back/Forward history (P0-3: Node
 * ids are content-stable across a re-index), but a Node the re-index deleted
 * used to stay in it — Back stayed enabled and stepped to a Node no longer
 * on the map. History is now pruned to the Nodes the refreshed map has.
 *
 * Drives the real `CodeMap` against a fake `window.driller`; history is built
 * the way a user builds it, through Node detail's "Go to …" links.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap, type CodeMapOk } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;

/** The fixture map, with "Go to" links handleRequest → serviceA → repository. */
function linkedMap(): CodeMapOk {
  const map = pathTraceBasicMap();
  map.nodes = map.nodes.map((node) => {
    if (node.id === N.handleRequest.id) return { ...node, fileTopLevel: [{ id: N.serviceA.id, kind: 'CALLS' }] };
    if (node.id === N.serviceA.id) return { ...node, fileTopLevel: [{ id: N.repository.id, kind: 'CALLS' }] };
    return node;
  });
  return map;
}

/** The same map after a re-index that deleted serviceA (and its edges). */
function withoutServiceA(): CodeMapOk {
  const map = linkedMap();
  map.nodes = map.nodes.filter((node) => node.id !== N.serviceA.id);
  map.edges = map.edges.filter((edge) => edge.source !== N.serviceA.id && edge.target !== N.serviceA.id);
  return map;
}

function props(dataVersion: number): CodeMapProps {
  const noop = () => {};
  return {
    projectPath: FIXTURE_PROJECT_PATH,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode: 'codeMap',
    onRequestCodeMapMode: noop,
    graphServiceAvailable: true,
    dataVersion,
    onMapState: noop,
    onDiffScopeSynced: noop,
    onOpenSettings: noop,
    onReindex: async () => true,
    onSwitchSection: noop,
  };
}

const measure = () => resizeObservers.resizeAll(elementSize.width, elementSize.height);
const backButton = () => screen.getByRole('button', { name: 'Back' });
const drawn = (id: string) => document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`) !== null;

async function goTo(from: string, to: string): Promise<void> {
  const card = await waitFor(() => {
    measure();
    // W-058: `from` is the Node the last step went to, so it may be marked last opened.
    return screen.getByRole('button', { name: new RegExp(`^Function ${from},( last opened,)? open Node detail`) });
  }, FIND);
  fireEvent.click(card);
  const detail = await screen.findByRole('dialog', { name: `Node detail: ${from}` }, FIND);
  act(() => within(detail).getByRole('button', { name: new RegExp(`^Go to ${to}`) }).focus());
  fireEvent.click(within(detail).getByRole('button', { name: new RegExp(`^Go to ${to}`) }));
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null), FIND);
}

describe('W-061: Back/Forward after a re-index that deleted a Node', () => {
  it('Back no longer steps to the deleted Node', BUDGET, async () => {
    let map = linkedMap();
    createFakeDrillerApi({
      getCodeMap: async () => structuredClone(map),
      getShowFoldedKinds: async () => false,
      getEntryPins: async () => [],
      listEntryCandidates: async () => pathTraceBasicListing(),
    }).install();
    const view = render(<CodeMap {...props(0)} />);

    await goTo(N.handleRequest.name, N.serviceA.name);
    await goTo(N.serviceA.name, N.repository.name);
    await waitFor(() => assert.equal(backButton().hasAttribute('disabled'), false, 'Back would return to serviceA'), FIND);

    // A re-index deleted serviceA; the map refreshes in place (P0-3).
    map = withoutServiceA();
    view.rerender(<CodeMap {...props(1)} />);
    await waitFor(() => {
      measure();
      assert.equal(drawn(N.serviceA.id), false, 'the refreshed map is drawn');
      assert.equal(drawn(N.repository.id), true);
    }, FIND);

    await waitFor(() => assert.equal(backButton().hasAttribute('disabled'), true, 'nothing left to go back to'), FIND);
  });
});
