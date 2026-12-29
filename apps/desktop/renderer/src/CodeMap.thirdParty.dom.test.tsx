/**
 * W-185: vendored code at the edge of the map. A vendor function project
 * code calls is drawn as a card marked as a third-party implementation, with
 * no summary and no risk signals; its caller's Node detail lists it under
 * "Calls into third-party code", one click from its card.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import type { CodeMapNode } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { shownCards, waitForShown } from './test/canvasShown';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicMap } from './test/mapFixture';
import { TIME_SCALE } from './test/timeScale';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * TIME_SCALE };
const FIND = { timeout: 1_500 * TIME_SCALE };
const N = FIXTURE_NODES;

const PARSE: CodeMapNode = {
  id: 'third_party/md/parse.ts::parse',
  name: 'parse',
  file: 'third_party/md/parse.ts',
  startLine: 1,
  endLine: 40,
  kind: 'Function',
  summaryStatus: 'third-party',
  riskSignals: [],
  thirdParty: true,
};
const TOKENIZE: CodeMapNode = { ...PARSE, id: 'extern/tok/tokenize.ts::tokenize', name: 'tokenize', file: 'extern/tok/tokenize.ts' };

const RENDER: CodeMapNode = { ...N.serviceA, id: 'web/render.ts::render', name: 'render', file: 'web/render.ts' };
const FORMAT: CodeMapNode = { ...N.serviceB, id: 'web/format.ts::format', name: 'format', file: 'web/format.ts' };

function mount(): void {
  const map = pathTraceBasicMap();
  map.nodes = [
    { ...RENDER, thirdPartyCalls: [PARSE, TOKENIZE].map(({ id, name, file }) => ({ id, name, file })) },
    FORMAT,
    PARSE,
    TOKENIZE,
  ];
  map.edges = [
    { source: RENDER.id, target: FORMAT.id, kind: 'CALLS' },
    { source: RENDER.id, target: PARSE.id, kind: 'CALLS' },
    { source: RENDER.id, target: TOKENIZE.id, kind: 'CALLS' },
  ];
  map.foldedModules = [];
  createFakeDrillerApi({
    getCodeMap: async () => map,
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
    listEntryCandidates: async () => ({ status: 'none' }),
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

async function card(id: string): Promise<HTMLElement> {
  return waitForShown(() => {
    const found = shownCards()
      .find((node) => node.getAttribute('data-id') === id)
      ?.querySelector<HTMLElement>('.code-map__node');
    assert.ok(found, `the card for ${id}, shown`);
    return found;
  }, FIND.timeout);
}

/** Opens Node detail from the card of the Node with `id`; returns the dialog. */
async function openDetail(id: string): Promise<HTMLElement> {
  const open = await waitForShown(() => {
    const shown = shownCards().find((node) => node.getAttribute('data-id') === id);
    const found = shown?.querySelector<HTMLElement>('button[aria-label$="open Node detail"]');
    assert.ok(found, `the card for ${id}, shown`);
    return found;
  }, FIND.timeout);
  await act(async () => {
    fireEvent.click(open);
  });
  return screen.getByRole('dialog', { name: /^Node detail: / });
}

describe('W-185: third-party code at the edge of the map', () => {
  it('a third-party card says what it is in place of a summary', BUDGET, async () => {
    mount();
    const parse = within(await card(PARSE.id));
    assert.ok(parse.getByText('Third-party implementation'));
    assert.equal(parse.queryByText('Summary pending…'), null);
    // A project card still waits for its summary as before.
    assert.ok(within(await card(FORMAT.id)).getByText('Summary pending…'));
  });

  it("its caller's Node detail lists the third-party code it calls, each one click from its card", BUDGET, async () => {
    mount();
    const dialog = within(await openDetail(RENDER.id));
    const section = dialog.getByRole('region', { name: 'Calls into third-party code (2)' });
    const goToParse = within(section).getByRole('button', { name: 'Go to parse (third party, third_party/md/parse.ts)' });
    assert.ok(within(section).getByRole('button', { name: 'Go to tokenize (third party, extern/tok/tokenize.ts)' }));
    await act(async () => {
      fireEvent.click(goToParse);
    });
    assert.equal(screen.queryByRole('dialog', { name: /^Node detail: / }), null, 'Node detail closes to show the map');
  });

  it('project code that calls no third-party code has no such section', BUDGET, async () => {
    mount();
    const dialog = within(await openDetail(FORMAT.id));
    assert.equal(dialog.queryByRole('region', { name: /^Calls into third-party code/ }), null);
  });

  it('a third-party Node detail offers no summary to generate, and says why', BUDGET, async () => {
    mount();
    const dialog = within(await openDetail(PARSE.id));
    assert.ok(dialog.getByText(/^Third-party implementation — not summarized\./));
    assert.equal(dialog.queryByRole('button', { name: /Generate summary|Regenerate/ }), null);
    assert.ok(dialog.getByText('No risk signals shown.'));
  });
});
