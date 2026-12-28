/**
 * W-184: a method is named by the type it is defined in (`Ledger.record`)
 * wherever driller shows its name as text — Node detail, Path Trace's step
 * list and its chooser — while its map card keeps the bare name, so card
 * widths (and the community layout they feed) do not change. Node detail
 * also says what the method's type implements, from the backend's
 * `IMPLEMENTS` edges, and opens that interface.
 *
 * Drives the real `CodeMap` against a fake `window.driller`, over the
 * path-trace-basic fixture with three of its Nodes made methods.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { FoldedType, PathTraceResult } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { groupNodesIntoHealthClusters, HealthAuditClusterRow, healthRowLocations } from './healthAudit';
import { buildPrReviewMetricRows } from './prReviewMetrics';
import { waitForShown } from './test/canvasShown';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { type CodeMapOk, FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';
import { TIME_SCALE } from './test/timeScale';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * TIME_SCALE };
const FIND = { timeout: 1_500 * TIME_SCALE };
const N = FIXTURE_NODES;

const PRICE_SOURCE: FoldedType = {
  id: 'contracts.ts::PriceSource',
  name: 'PriceSource',
  kind: 'Interface',
  file: 'contracts.ts',
  startLine: 1,
  endLine: 4,
  usedBy: [],
  usedByTotal: 0,
  usedByKinds: [],
  implements: [],
  implementedBy: [],
  refersTo: [],
  referencedByTypes: [],
};

/** path-trace-basic, with `serviceA` a `Ledger` method and the two `helper`s methods of `Cart` and `Order`. */
function methodMap(): CodeMapOk {
  const map = pathTraceBasicMap();
  const memberOf: Record<string, NonNullable<CodeMapOk['nodes'][number]['memberOf']>> = {
    [N.serviceA.id]: { id: 'billing.ts::Ledger', name: 'Ledger', implements: [PRICE_SOURCE.id] },
    [N.helperA.id]: { id: 'utilA.ts::Cart', name: 'Cart' },
    [N.helperB.id]: { id: 'utilB.ts::Order', name: 'Order' },
  };
  return {
    ...map,
    nodes: map.nodes.map((node) => {
      const type = memberOf[node.id];
      return type === undefined ? node : { ...node, ...(node.id === N.serviceA.id ? { name: 'record' } : {}), memberOf: type };
    }),
    foldedTypes: [PRICE_SOURCE],
  };
}

const found = (path: string[]): PathTraceResult => ({
  status: 'found',
  path,
  parents: Object.assign(
    Object.create(null) as Record<string, string | null>,
    Object.fromEntries(path.map((id, index) => [id, index === 0 ? null : path[index - 1]!])),
  ),
  depths: Object.assign(Object.create(null) as Record<string, number>, Object.fromEntries(path.map((id, index) => [id, index]))),
});

function mount(): void {
  const map = methodMap();
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  createFakeDrillerApi({
    getCodeMap: async () => methodMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
    logDiagnosticEvent: async () => undefined,
    tracePath: async (query: string): Promise<PathTraceResult> =>
      query === 'helper'
        ? { status: 'ambiguous', candidates: [byId.get(N.helperA.id)!, byId.get(N.helperB.id)!] }
        : found([N.handleRequest.id, N.serviceA.id]),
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

const cardOf = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);

async function openDetail(id: string): Promise<HTMLElement> {
  const open = await waitForShown(() => {
    const button = cardOf(id)?.querySelector<HTMLElement>('button[aria-label$="open Node detail"]');
    assert.ok(button, `the card for ${id}`);
    return button;
  }, FIND.timeout);
  await act(async () => {
    fireEvent.click(open);
  });
  return screen.getByRole('dialog', { name: /^Node detail: / });
}

const input = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Path Trace query' });
async function trace(query: string): Promise<void> {
  await waitFor(() => assert.ok(input()), FIND);
  fireEvent.change(input(), { target: { value: query } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^(Trace|Searching…)$/ }));
  });
}

describe('W-184: a method is named by its type', () => {
  it('in Node detail, while its map card keeps the bare name', BUDGET, async () => {
    mount();
    const dialog = await openDetail(N.serviceA.id);
    assert.equal(dialog.getAttribute('aria-label'), 'Node detail: Ledger.record');
    assert.equal(dialog.querySelector('.code-map__node-detail-name-text')?.textContent, 'Ledger.record');
    assert.equal(cardOf(N.serviceA.id)?.querySelector('.code-map__node-id')?.textContent, 'record');
  });

  it('says what its type implements, and opens that interface', BUDGET, async () => {
    mount();
    const dialog = await openDetail(N.serviceA.id);
    const section = within(dialog).getByRole('region', { name: 'Implements' });
    assert.equal(section.querySelector('p')?.textContent, 'Ledger implements PriceSource');
    await act(async () => {
      fireEvent.click(within(section).getByRole('button', { name: 'Open interface PriceSource' }));
    });
    await waitFor(() => assert.ok(screen.getByRole('dialog', { name: 'Type detail: PriceSource' })), FIND);
  });

  it('claims nothing implemented when its type implements nothing', BUDGET, async () => {
    mount();
    const dialog = await openDetail(N.helperA.id);
    assert.equal(within(dialog).queryByRole('region', { name: 'Implements' }), null);
  });

  it('tells two methods named alike apart by their types, not their files', BUDGET, async () => {
    mount();
    const dialog = await openDetail(N.helperA.id);
    assert.equal(dialog.getAttribute('aria-label'), 'Node detail: Cart.helper');
    assert.notEqual(dialog.querySelector('.code-map__node-detail-module')?.textContent, 'utilA.ts', 'no file needed to tell them apart');
  });

  it('in a Path Trace step list', BUDGET, async () => {
    mount();
    await trace('record');
    await waitFor(() => {
      const rows = [...document.querySelectorAll('.code-map__path-trace-stack-row-name')].map((row) => row.textContent);
      assert.deepEqual(rows, ['handleRequest', 'Ledger.record']);
    }, FIND);
  });

  it('in the Path Trace chooser', BUDGET, async () => {
    mount();
    await trace('helper');
    const region = await waitFor(() => screen.getByRole('region', { name: /Multiple matches/ }), FIND);
    const names = within(region)
      .getAllByRole('button')
      .map((button) => button.querySelector('code')?.textContent)
      .filter((name) => name !== undefined);
    assert.deepEqual(names, ['Cart.helper', 'Order.helper']);
  });
});

describe('W-184: a method is named by its type in the review tables', () => {
  const methods = () => methodMap().nodes.filter((node) => node.memberOf !== undefined);

  it('in the PR Review metrics table', () => {
    const nodes = methods();
    const { rows } = buildPrReviewMetricRows(nodes, new Set(nodes.map((node) => node.id)), null, 0);
    assert.deepEqual(rows.map((row) => row.name).sort(), ['Cart.helper', 'Ledger.record', 'Order.helper']);
  });

  it('in a Health Audit row', () => {
    const ledger = methods().find((node) => node.id === N.serviceA.id)!;
    const member = groupNodesIntoHealthClusters([ledger]).clusters[0]!.nodes[0]!;
    const { container } = render(<HealthAuditClusterRow member={member} onActivate={() => {}} />);
    assert.equal(container.querySelector('.code-map__health-row-name')?.textContent, 'Ledger.record');
  });

  it('so two types’ methods of one name in one file need no other qualifier', () => {
    const cart = { ...N.helperA, memberOf: { id: 'util.ts::Cart', name: 'Cart' } };
    const order = { ...N.helperA, id: 'util.ts::Order.helper', startLine: 30, memberOf: { id: 'util.ts::Order', name: 'Order' } };
    const [a, b] = healthRowLocations([cart, order], FIXTURE_PROJECT_PATH);
    assert.equal(a, b, 'the location line alone; the names already differ');
  });
});
