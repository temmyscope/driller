/**
 * W-147: in Path Trace's one search field, `from -> to` traces only the call
 * routes from one Node to another (founder, 2026-11-20). The call tree shows
 * every Node on a route and marks the target; no route, an ambiguous end and
 * an end that matches nothing each say which end and what to do.
 *
 * Drives the real `CodeMap` against a fake `window.driller` whose `tracePath`
 * runs the real `traceCallPath` over the basic fixture's map:
 *   handleRequest -> serviceA, serviceB; both -> repository;
 *   repository <-> cacheLookup; two unconnected `helper`s.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { traceCallPath } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;

function mount(): FakeDrillerApi {
  const map = pathTraceBasicMap();
  const fake = createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
    logDiagnosticEvent: async () => undefined,
    tracePath: async (query: string, _section?: string, target?: string) => traceCallPath(map.nodes, map.edges, query, target),
  });
  fake.install();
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
  return fake;
}

const input = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Path Trace query' });

async function trace(text: string): Promise<void> {
  await waitFor(() => assert.ok(input()), FIND);
  fireEvent.change(input(), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^(Trace|Searching…)$/ }));
  });
}

const rowNames = (region: HTMLElement) =>
  [...region.querySelectorAll('.code-map__path-trace-stack-row-name')].map((name) => name.textContent);

describe('W-147: tracing from one Node to another in the search field', () => {
  it('"handleRequest -> repository" shows both services on the way, marks repository as the target, and leaves out cacheLookup', BUDGET, async () => {
    const fake = mount();
    await trace('handleRequest -> repository');
    const tree = await waitFor(() => screen.getByRole('region', { name: 'Call tree' }), FIND);

    assert.deepEqual(fake.calls.tracePath.at(-1), ['handleRequest', undefined, 'repository']);
    assert.deepEqual(new Set(rowNames(tree)), new Set(['handleRequest', 'serviceA', 'serviceB', 'repository']));
    assert.match(tree.textContent ?? '', /Call routes from handleRequest to repository/);
    const target = within(tree).getByRole('button', { name: /repository.*target/ });
    assert.ok(target, 'the target row says it is the target');
  });

  it('a plain query is the whole call tree, as before', BUDGET, async () => {
    const fake = mount();
    await trace('handleRequest');
    const tree = await waitFor(() => screen.getByRole('region', { name: 'Call tree' }), FIND);
    assert.deepEqual(fake.calls.tracePath.at(-1), ['handleRequest', undefined]);
    assert.ok(rowNames(tree).includes('cacheLookup'));
    assert.doesNotMatch(tree.textContent ?? '', /Call routes from/);
  });

  it('with no route either way, it says so', BUDGET, async () => {
    mount();
    await trace('serviceA -> serviceB');
    await waitFor(() => screen.getByText('No call route from serviceA to serviceB in indexed code.'), FIND);
    assert.equal(screen.queryByRole('button', { name: /^Trace serviceB -> serviceA$/ }), null);
  });

  it('asked the wrong way round, it says the route runs the other way and offers to trace that', BUDGET, async () => {
    const fake = mount();
    await trace('repository -> handleRequest');
    await waitFor(() => screen.getByText(/No call route from repository to handleRequest in indexed code — but handleRequest reaches repository\./), FIND);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trace handleRequest -> repository' }));
    });
    await waitFor(() => screen.getByRole('region', { name: 'Call tree' }), FIND);
    assert.equal(input().value, 'handleRequest -> repository', 'the field shows what was traced');
    assert.deepEqual(fake.calls.tracePath.at(-1), ['handleRequest', undefined, 'repository']);
  });

  it('a target that means two Nodes asks which, and the pick keeps the start', BUDGET, async () => {
    const fake = mount();
    await trace('handleRequest -> helper');
    const region = await waitFor(() => screen.getByRole('region', { name: 'Multiple matches for the target — pick one' }), FIND);

    const pick = within(region).getAllByRole('button').find((button) => button.textContent?.includes('utilB'));
    assert.ok(pick, 'utilB’s helper is offered');
    await act(async () => {
      fireEvent.click(pick);
    });
    assert.equal(input().value, `handleRequest -> ${N.helperB.id}`);
    assert.deepEqual(fake.calls.tracePath.at(-1), ['handleRequest', undefined, N.helperB.id]);
    await waitFor(() => screen.getByText('No call route from handleRequest to helper in indexed code.'), FIND);
  });

  it('a start that means two Nodes asks which start, and the pick keeps the target', BUDGET, async () => {
    const fake = mount();
    await trace('helper -> repository');
    const region = await waitFor(() => screen.getByRole('region', { name: 'Multiple matches — pick one' }), FIND);
    const pick = within(region).getAllByRole('button').find((button) => button.textContent?.includes('utilA'));
    assert.ok(pick);
    await act(async () => {
      fireEvent.click(pick);
    });
    assert.equal(input().value, `${N.helperA.id} -> repository`);
    assert.deepEqual(fake.calls.tracePath.at(-1), [N.helperA.id, undefined, 'repository']);
  });

  it('a target that matches nothing says it is the target that was not found', BUDGET, async () => {
    mount();
    await trace('handleRequest -> nothingLikeThis');
    await waitFor(() => screen.getByText('No Node in indexed code matches the target, nothingLikeThis.'), FIND);
  });

  it('an arrow with nothing before it asks for the start, and traces nothing', BUDGET, async () => {
    const fake = mount();
    await trace('-> repository');
    await waitFor(() => screen.getByText('Name the Node to trace from, before the arrow.'), FIND);
    assert.equal(fake.calls.tracePath.length, 0);
  });
});

describe('W-124: Dismiss', () => {
  it('clears a found trace and logs the dismissal once, with what was traced and how it came out', BUDGET, async () => {
    const fake = mount();
    await trace('handleRequest -> repository');
    const tree = await waitFor(() => screen.getByRole('region', { name: 'Call tree' }), FIND);
    await act(async () => {
      fireEvent.click(within(tree).getByRole('button', { name: 'Dismiss' }));
    });
    assert.equal(screen.queryByRole('region', { name: 'Call tree' }), null, 'the trace is gone');
    assert.equal(fake.calls.logDiagnosticEvent.length, 1);
    const [entry] = fake.calls.logDiagnosticEvent[0]!;
    assert.deepEqual({ ...entry, timestamp: 'at' }, {
      eventType: 'path-trace-dismissed',
      timestamp: 'at',
      query: 'handleRequest -> repository',
      resultStatus: 'found',
    });
  });

  it('a dismissed no-route notice is logged as no-route', BUDGET, async () => {
    const fake = mount();
    await trace('serviceA -> serviceB');
    await waitFor(() => screen.getByText('No call route from serviceA to serviceB in indexed code.'), FIND);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    });
    assert.equal(screen.queryByText('No call route from serviceA to serviceB in indexed code.'), null);
    assert.equal((fake.calls.logDiagnosticEvent[0]![0] as { resultStatus: string }).resultStatus, 'no-route');
  });

  it('a log that fails to write still clears the trace', BUDGET, async () => {
    const fake = mount();
    fake.stub('logDiagnosticEvent', async () => {
      throw new Error('disk full');
    });
    await trace('handleRequest');
    const tree = await waitFor(() => screen.getByRole('region', { name: 'Call tree' }), FIND);
    await act(async () => {
      fireEvent.click(within(tree).getByRole('button', { name: 'Dismiss' }));
    });
    assert.equal(screen.queryByRole('region', { name: 'Call tree' }), null);
  });
});

describe('W-095: a trace that reached more Nodes than it returned', () => {
  it('the call tree says it shows only the nearest, and how many were reached', BUDGET, async () => {
    const fake = mount();
    fake.stub('tracePath', async () => ({
      status: 'found',
      path: [N.handleRequest.id, N.serviceA.id, N.serviceB.id],
      parents: Object.assign(Object.create(null) as Record<string, string | null>, {
        [N.handleRequest.id]: null,
        [N.serviceA.id]: N.handleRequest.id,
        [N.serviceB.id]: N.handleRequest.id,
      }),
      depths: Object.assign(Object.create(null) as Record<string, number>, { [N.handleRequest.id]: 0, [N.serviceA.id]: 1, [N.serviceB.id]: 1 }),
      totalReached: 2_500,
    }));
    await trace('handleRequest');
    const tree = await waitFor(() => screen.getByRole('region', { name: 'Call tree' }), FIND);
    assert.match(tree.textContent ?? '', /Showing the 3 nearest of 2,500 Nodes reached\./);
  });

  it('a trace returned whole says nothing of the kind', BUDGET, async () => {
    mount();
    await trace('handleRequest');
    const tree = await waitFor(() => screen.getByRole('region', { name: 'Call tree' }), FIND);
    assert.doesNotMatch(tree.textContent ?? '', /nearest of/);
  });
});

/** What a screen reader reads of `element`: its text without aria-hidden parts. */
function spokenText(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? '';
}

describe('W-106: the ambiguous-match notice says something its region name does not', () => {
  it('a start that matches several: the status names how many, and what was typed', BUDGET, async () => {
    mount();
    await trace('helper');
    const region = await waitFor(() => screen.getByRole('region', { name: 'Multiple matches — pick one' }), FIND);
    assert.equal(spokenText(within(region).getByRole('status')), '2 Nodes match “helper” — pick one to trace:');
  });

  it('a target that matches several: the same, for the target', BUDGET, async () => {
    mount();
    await trace('handleRequest -> helper');
    const region = await waitFor(() => screen.getByRole('region', { name: 'Multiple matches for the target — pick one' }), FIND);
    assert.equal(spokenText(within(region).getByRole('status')), '2 Nodes match the target “helper” — pick one to trace to:');
  });
});
