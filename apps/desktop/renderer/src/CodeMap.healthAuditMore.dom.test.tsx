/**
 * W-157: a Health Audit card shows its module's worst 8 Nodes, and the rest
 * used to sit in an inert "+N more Nodes" line — on driller's own map, 59 of
 * 1,324 Nodes were reachable. The founder kept the 12 × 8 caps and made the
 * remainder open: pressing it expands that card to its full worst-first list,
 * and pressing again folds it back.
 *
 * Drives the real `CodeMap` in Health Audit mode against a fake
 * `window.driller`, on the dev scale fixture, whose files share one directory
 * and so make one card well over the cap.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { env } from 'node:process';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_PROJECT_PATH, syntheticMap } from './test/mapFixture';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * (env.CI === 'true' ? 2 : 1) };
const FIND = { timeout: 1_500 * (env.CI === 'true' ? 2 : 1) };

function props(): CodeMapProps {
  const noop = () => {};
  return {
    projectPath: FIXTURE_PROJECT_PATH,
    noSummaryBackendAvailable: false,
    cloudSelectedNoKey: false,
    mode: 'healthAudit',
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

async function openHealthAudit(): Promise<HTMLElement> {
  createFakeDrillerApi({
    getCodeMap: async () => syntheticMap({ nodes: 60 }),
    getShowFoldedKinds: async () => false,
    getEntryPins: async () => [],
  }).install();
  render(<CodeMap {...props()} />);
  return waitFor(() => {
    const card = screen.getAllByRole('heading', { level: 3 })[0]?.closest('li');
    assert.ok(card, 'a module card');
    return card as HTMLElement;
  }, FIND);
}

const rows = (card: HTMLElement) => within(card).getAllByRole('listitem').map((row) => row.textContent ?? '');
const moreButton = (card: HTMLElement) => within(card).getByRole('button', { name: /more Nodes?/ });

describe('W-157: a Health Audit card’s "+N more" opens the rest of its module', () => {
  it('a module over the cap shows its worst 8 and a button for the rest, which expands and folds the card', BUDGET, async () => {
    const card = await openHealthAudit();
    const worstEight = rows(card);
    assert.equal(worstEight.length, 8, 'the worst 8 first');

    const more = moreButton(card);
    const hidden = Number(/\+(\d+) more Nodes?/.exec(more.textContent ?? '')?.[1]);
    assert.ok(hidden > 0, `a count of the rest: ${more.textContent}`);
    assert.equal(more.getAttribute('aria-expanded'), 'false');

    fireEvent.click(more);
    const all = rows(card);
    assert.equal(all.length, 8 + hidden, 'every Node in the module');
    assert.deepEqual(all.slice(0, 8), worstEight, 'the worst 8 stay first, in order');
    const fold = within(card).getByRole('button', { name: /^Show fewer/ });
    assert.equal(fold.getAttribute('aria-expanded'), 'true');

    fireEvent.click(fold);
    assert.deepEqual(rows(card), worstEight, 'folded back to the worst 8');
    assert.equal(moreButton(card).getAttribute('aria-expanded'), 'false');
  });

  it('a row the expansion revealed opens like any other row', BUDGET, async () => {
    const card = await openHealthAudit();
    fireEvent.click(moreButton(card));
    const lastRow = within(card).getAllByRole('listitem').at(-1);
    assert.ok(lastRow);
    const name = lastRow.querySelector('.code-map__health-row-name')?.textContent ?? '';
    fireEvent.click(within(lastRow).getByRole('button'));
    await screen.findByRole('dialog', { name: `Node detail: ${name}` }, FIND);
  });
});
