/**
 * W-063: what the Graph Service tells the window, when the window cannot
 * hear it. On macOS the app outlives its window, and any window spends a
 * moment loading before its page has subscribed. A message sent in either
 * gap was dropped — the hardware advisory, which the Graph Service posts
 * once, was then lost for the session.
 *
 * The relay keeps the latest message on each state channel and delivers it
 * to the next page that finishes loading. Progress batches are not kept: a
 * page that loads fetches the map, which already holds every summary.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRendererRelay } from './renderer-relay';

const STATE = ['status', 'advisory', 'model'];

/** A page: what it received, in order. */
function page(): { sent: [string, unknown][]; send: (channel: string, message: unknown) => void } {
  const sent: [string, unknown][] = [];
  return { sent, send: (channel, message) => sent.push([channel, message]) };
}

describe('W-063: the window hears what was said while it could not', () => {
  it('a loaded page gets each message as it is sent', () => {
    const relay = createRendererRelay(STATE);
    const window = page();
    relay.pageLoaded(window);
    relay.send('advisory', { kind: 'degenerate-results' });
    relay.send('progress', { updated: ['n1'] });
    assert.deepEqual(window.sent, [
      ['advisory', { kind: 'degenerate-results' }],
      ['progress', { updated: ['n1'] }],
    ]);
  });

  it('the advisory sent while no window exists reaches the next window once its page loads', () => {
    const relay = createRendererRelay(STATE);
    relay.send('advisory', { kind: 'degenerate-results' });
    const reopened = page();
    relay.pageLoaded(reopened);
    assert.deepEqual(reopened.sent, [['advisory', { kind: 'degenerate-results' }]]);
  });

  it('a page still loading gets nothing until it has loaded, then the current state', () => {
    const relay = createRendererRelay(STATE);
    const window = page();
    relay.pageLoaded(window);
    relay.pageUnloaded();
    relay.send('status', { state: 'indexing' });
    relay.send('status', { state: 'indexed' });
    assert.deepEqual(window.sent, [], 'nothing reaches a page that has not subscribed yet');
    relay.pageLoaded(window);
    assert.deepEqual(window.sent, [['status', { state: 'indexed' }]], 'only the latest state, not every step to it');
  });

  it('progress sent while no page listens is not replayed; the page refetches the map instead', () => {
    const relay = createRendererRelay(STATE);
    relay.send('progress', { updated: ['n1'] });
    const window = page();
    relay.pageLoaded(window);
    assert.deepEqual(window.sent, []);
  });

  it('a page that reloads is told the current state again', () => {
    const relay = createRendererRelay(STATE);
    const window = page();
    relay.pageLoaded(window);
    relay.send('model', { state: 'ready' });
    relay.pageUnloaded();
    relay.pageLoaded(window);
    assert.deepEqual(window.sent, [
      ['model', { state: 'ready' }],
      ['model', { state: 'ready' }],
    ]);
  });

  it('a state that no longer holds is forgotten, so no later page is told it', () => {
    const relay = createRendererRelay([...STATE, 'keyRejected']);
    relay.send('keyRejected', { path: '/projects/shop' });
    relay.forget('keyRejected');
    const window = page();
    relay.pageLoaded(window);
    assert.deepEqual(window.sent, []);
  });
});
