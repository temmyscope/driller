/**
 * W-061: a refresh after a re-index keeps Back/Forward history (P0-3: Node
 * ids are content-stable), but a Node the re-index deleted used to stay in
 * it, so Back/Forward stepped to a Node that is no longer on the map.
 * `historyWithoutMissingNodes` drops those entries, keeping the current
 * position on the same logical entry.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { historyWithoutMissingNodes, type HistoryEntry, type NavigationHistory } from './revealView';

const node = (id: string): HistoryEntry => ({ kind: 'node', id });
const ids = (history: NavigationHistory) => history.stack.map((entry) => (entry.kind === 'node' ? entry.id : entry.kind));
const live = (...present: string[]) => (id: string) => present.includes(id);

describe('W-061: history after a refresh that deleted Nodes', () => {
  it('drops the deleted Nodes; the current entry stays current', () => {
    const before: NavigationHistory = { stack: [node('a'), node('gone'), node('b'), node('c')], index: 2 };
    const after = historyWithoutMissingNodes(before, live('a', 'b', 'c'));
    assert.deepEqual(ids(after), ['a', 'b', 'c']);
    assert.equal(after.index, 1, 'still on b');
  });

  it('when the current entry itself is gone, the one before it becomes current', () => {
    const after = historyWithoutMissingNodes({ stack: [node('a'), node('gone'), node('c')], index: 1 }, live('a', 'c'));
    assert.deepEqual(ids(after), ['a', 'c']);
    assert.equal(after.index, 0);
  });

  it('two visits of one Node left side by side by a deletion become one, as a push would have made them', () => {
    const after = historyWithoutMissingNodes({ stack: [node('a'), node('gone'), node('a'), node('b')], index: 3 }, live('a', 'b'));
    assert.deepEqual(ids(after), ['a', 'b']);
    assert.equal(after.index, 1);
  });

  it('everything gone: an empty history, before the first entry', () => {
    assert.deepEqual(historyWithoutMissingNodes({ stack: [node('x'), node('y')], index: 1 }, live()), { stack: [], index: -1 });
  });

  it('nothing deleted: the very same history, so nothing re-renders', () => {
    const before: NavigationHistory = { stack: [node('a'), node('b')], index: 1 };
    assert.equal(historyWithoutMissingNodes(before, live('a', 'b')), before);
  });

  it('reveal and community steps are kept: they are rebased or intersected on restore', () => {
    const community: HistoryEntry = {
      kind: 'community',
      before: new Set(),
      after: new Set(['c1']),
      communityId: 'c1',
      label: 'c1',
      memberCount: 2,
      step: 'expand',
    } as HistoryEntry;
    const after = historyWithoutMissingNodes({ stack: [node('gone'), community, node('a')], index: 2 }, live('a'));
    assert.deepEqual(ids(after), ['community', 'a']);
    assert.equal(after.index, 1);
  });
});
