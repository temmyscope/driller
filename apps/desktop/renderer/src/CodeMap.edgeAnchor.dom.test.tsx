/**
 * W-058: an edge click opens the end that is NOT the Node last opened or
 * travelled to, so the same edge can lead to either end. That Node was
 * invisible once Node detail closed, so which end a click would open was
 * a guess. Its card now says so, in text and in its accessible name.
 *
 * Rendered for real (jsdom, a fake `window.driller`), over the basic
 * fixture: `handleRequest` calls `serviceA` and `serviceB`.
 */
import './test/domEnv';
import { cleanupAfterEach, elementSize, resizeObservers } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 3_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;
const MARK = 'Last opened';

function props(): CodeMapProps {
  const noop = () => {};
  return {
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
}

const measure = () => resizeObservers.resizeAll(elementSize.width, elementSize.height);

function nodeCard(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] .code-map__node-open`);
}

/** The ids of every card showing the mark. */
function markedIds(): string[] {
  return [...document.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')]
    .filter((node) => (node.textContent ?? '').includes(MARK))
    .map((node) => node.getAttribute('data-id') ?? '');
}

async function mount(): Promise<void> {
  createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
  }).install();
  render(<CodeMap {...props()} />);
  await waitFor(() => {
    measure();
    assert.ok(nodeCard(N.serviceA.id), 'the map is drawn');
  }, FIND);
}

async function openAndClose(name: string): Promise<void> {
  const card = await waitFor(() => {
    measure();
    return screen.getByRole('button', { name: new RegExp(`^Function ${name},`) });
  }, FIND);
  fireEvent.click(card);
  const detail = await screen.findByRole('dialog', { name: `Node detail: ${name}` }, FIND);
  const close = within(detail)
    .getAllByRole('button')
    .find((button) => button.textContent === '[esc] close Node detail');
  assert.ok(close, 'Node detail has its close button');
  fireEvent.click(close);
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null), FIND);
}

describe('W-058: the Node an edge click resolves from is marked on the map', () => {
  it('nothing is marked before any Node has been opened', BUDGET, async () => {
    await mount();
    assert.deepEqual(markedIds(), []);
  });

  it('a Node opened and closed again keeps the mark, in text and in its name', BUDGET, async () => {
    await mount();
    await openAndClose(N.handleRequest.name);
    await waitFor(() => assert.deepEqual(markedIds(), [N.handleRequest.id]), FIND);
    assert.match(nodeCard(N.handleRequest.id)?.getAttribute('aria-label') ?? '', /, last opened,/);
  });

  it('the mark moves to the next Node opened', BUDGET, async () => {
    await mount();
    await openAndClose(N.handleRequest.name);
    await openAndClose(N.serviceA.name);
    await waitFor(() => assert.deepEqual(markedIds(), [N.serviceA.id]), FIND);
  });

  it('following an edge moves the mark to the end the map went to', BUDGET, async () => {
    await mount();
    await openAndClose(N.handleRequest.name);
    const edge = await waitFor(() => {
      measure();
      const found = [...document.querySelectorAll<HTMLElement>('.react-flow__edge[data-id]')].find((element) => {
        const id = element.getAttribute('data-id') ?? '';
        return id.includes(N.handleRequest.id) && id.includes(N.serviceB.id);
      });
      assert.ok(found, 'the handleRequest → serviceB edge is drawn');
      return found;
    }, FIND);
    fireEvent.click(edge);
    await waitFor(() => assert.deepEqual(markedIds(), [N.serviceB.id]), FIND);
  });

  it('the map legend explains the mark once there is one (W-021)', BUDGET, async () => {
    await mount();
    assert.equal(screen.queryByRole('list', { name: 'Map highlights' }), null, 'no legend for marks that are not there');
    await openAndClose(N.handleRequest.name);
    const legend = await screen.findByRole('list', { name: 'Map highlights' }, FIND);
    assert.match(legend.textContent ?? '', /Last opened: clicking one of its edges opens the other end/);
  });
});
