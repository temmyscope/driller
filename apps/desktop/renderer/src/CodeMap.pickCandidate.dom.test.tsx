/**
 * W-088: after picking a disambiguation candidate the search box still held
 * the original ambiguous text, and nothing said which candidate was chosen —
 * so submitting again silently re-ran the ambiguous query. The box now holds
 * the picked Node's id (unique, so a re-submit traces exactly that Node).
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 * `domEnv` must stay the first import (see its header).
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { PathTraceResult } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi, type FakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicListing, pathTraceBasicMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };
const N = FIXTURE_NODES;
const leaf = (id: string): PathTraceResult => ({
  status: 'found',
  path: [id],
  parents: Object.assign(Object.create(null) as Record<string, string | null>, { [id]: null }),
  depths: Object.assign(Object.create(null) as Record<string, number>, { [id]: 0 }),
});

function mount(): FakeDrillerApi {
  const fake = createFakeDrillerApi({
    getCodeMap: async () => pathTraceBasicMap(),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => pathTraceBasicListing(),
    logDiagnosticEvent: async () => undefined,
    tracePath: async (query: string) =>
      query === 'helper'
        ? {
            status: 'ambiguous',
            candidates: [
              { id: N.helperA.id, name: N.helperA.name },
              { id: N.cacheLookup.id, name: N.cacheLookup.name },
            ],
          }
        : leaf(query),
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
async function submit(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^(Trace|Searching…)$/ }));
  });
}

describe('W-088: picking a candidate', () => {
  it('puts the picked Node in the search box, so submitting again traces exactly it', BUDGET, async () => {
    const fake = mount();
    await waitFor(() => assert.ok(input()), FIND);
    fireEvent.change(input(), { target: { value: 'helper' } });
    await submit();
    const region = await waitFor(() => screen.getByRole('region', { name: /Multiple matches/ }), FIND);

    await act(async () => {
      fireEvent.click(within(region).getAllByRole('button').find((button) => button.textContent?.includes(N.cacheLookup.name))!);
    });
    await waitFor(() => assert.equal(input().value, N.cacheLookup.id, 'the box names the pick'), FIND);

    await submit();
    await waitFor(() => {
      const queries = fake.calls.tracePath.map(([query]) => query);
      assert.deepEqual(queries, ['helper', N.cacheLookup.id, N.cacheLookup.id], 'the re-submit traces the pick, not the ambiguous text');
    }, FIND);
  });
});
