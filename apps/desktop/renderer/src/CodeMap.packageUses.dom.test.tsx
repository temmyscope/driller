/**
 * W-186: what a Node uses from packages, in its Node detail. The index
 * records nothing for a call into a package, so the list is read from the
 * file's own imports and says so; it is text, never a card or a link.
 *
 * Drives the real `CodeMap` against a fake `window.driller`.
 */
import './test/domEnv';
import { cleanupAfterEach } from './test/domEnv';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import type { CodeMapNode, PackageUsesUnread } from '@driller/ipc-contracts';

import { CodeMap, type CodeMapProps } from './CodeMap';
import { shownCards, waitForShown } from './test/canvasShown';
import { createFakeDrillerApi } from './test/fakeDrillerApi';
import { FIXTURE_NODES, FIXTURE_PROJECT_PATH, pathTraceBasicMap } from './test/mapFixture';
import { TIME_SCALE } from './test/timeScale';

afterEach(cleanupAfterEach);

const BUDGET = { timeout: 4_000 * TIME_SCALE };
const LOAD: CodeMapNode = { ...FIXTURE_NODES.serviceA, id: 'src/load.ts::load', name: 'load', file: 'src/load.ts' };

/** Mounts a map of the one Node `load` and opens its detail. */
async function openLoad(fields: Partial<CodeMapNode>): Promise<ReturnType<typeof within>> {
  const map = pathTraceBasicMap();
  map.nodes = [{ ...LOAD, ...fields }];
  map.edges = [];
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
  const open = await waitForShown(() => {
    const found = shownCards()[0]?.querySelector<HTMLElement>('button[aria-label$="open Node detail"]');
    assert.ok(found, "load's card, shown");
    return found;
  }, 1_500 * TIME_SCALE);
  assert.equal(shownCards().length, 1, 'a package is never a card');
  await act(async () => {
    fireEvent.click(open);
  });
  return within(screen.getByRole('dialog', { name: 'Node detail: load' }));
}

const rows = (section: HTMLElement) => within(section).getAllByRole('listitem').map((row) => row.textContent);

describe('W-186: what a Node uses from packages', () => {
  it('lists each name with its package, an alias with the name it stands for, and says where the list comes from', BUDGET, async () => {
    const dialog = await openLoad({
      packageUses: [
        { name: 'express', imported: 'default', from: 'express' },
        { name: 'rf', imported: 'readFile', from: 'node:fs/promises' },
        { name: 'path', imported: '*', from: 'node:path' },
        { name: 'z', imported: 'z', from: 'zod' },
      ],
    });
    const section = dialog.getByRole('region', { name: 'Uses from packages (4)' });
    assert.deepEqual(rows(section), ['express · express', 'readFile as rf · node:fs/promises', 'path · node:path', 'z · zod']);
    assert.ok(within(section).getByText("Read from this file's imports, not from the index."));
    assert.equal(within(section).queryByRole('button'), null, 'a package has no card to go to');
  });

  it('folds a long list behind "+N more"', BUDGET, async () => {
    const dialog = await openLoad({
      packageUses: Array.from({ length: 8 }, (_, i) => ({ name: `Icon${i}`, imported: `Icon${i}`, from: 'lucide-react' })),
    });
    const section = dialog.getByRole('region', { name: 'Uses from packages (8)' });
    assert.ok(within(section).getByText('+3 more'));
    assert.equal(rows(section).length, 8);
  });

  const reasons: [PackageUsesUnread, string][] = [
    ['unreadable', "Not known: this file couldn't be opened to read its imports."],
    ['syntax-error', "Not known: this file has a syntax error, so its imports couldn't be read."],
    ['not-located', "Not known: this function isn't at its indexed lines, so the file has probably changed. Re-index to read it again."],
  ];
  for (const [packageUsesUnread, text] of reasons) {
    it(`says the list is not known when the file was not read (${packageUsesUnread})`, BUDGET, async () => {
      const dialog = await openLoad({ packageUsesUnread });
      assert.ok(within(dialog.getByRole('region', { name: 'Uses from packages' })).getByText(text));
    });
  }

  it('shows no section when nothing was found: driller never claims a Node uses no package', BUDGET, async () => {
    const dialog = await openLoad({});
    assert.equal(dialog.queryByRole('region', { name: /^Uses from packages/ }), null);
    assert.equal(dialog.queryByText(/package/i), null);
  });
});
