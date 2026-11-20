/**
 * W-133: what the renderer may write to the local diagnostic log
 * (`diagnostic:log`). One validator per event the renderer is allowed to
 * send, so adding a second is one table entry, not a rewritten `if`; events
 * only main writes stay out; and an entry is rebuilt from its own fields,
 * never forwarded with whatever else the object carried.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { RENDERER_DIAGNOSTIC_EVENTS, parseRendererDiagnosticEntry } from './renderer-diagnostic-entry';

const DISMISSED = { eventType: 'path-trace-dismissed', timestamp: '2026-11-20T08:00:00.000Z', query: 'handleRequest', resultStatus: 'found' };

describe('W-133: a diagnostic entry from the renderer', () => {
  it('a Path Trace dismissal is written as sent', () => {
    assert.deepEqual(parseRendererDiagnosticEntry(DISMISSED), DISMISSED);
  });

  it('W-147: a dismissed "no call route" between two Nodes is written too', () => {
    const noRoute = { ...DISMISSED, query: 'repository -> handleRequest', resultStatus: 'no-route' };
    assert.deepEqual(parseRendererDiagnosticEntry(noRoute), noRoute);
  });

  it('is rebuilt from its own fields: anything else the object carries never reaches the disk', () => {
    assert.deepEqual(parseRendererDiagnosticEntry({ ...DISMISSED, cloudApiKey: 'sk-should-never-be-logged' }), DISMISSED);
  });

  it('refuses an event only main writes, such as a missing entry pin', () => {
    assert.equal(
      parseRendererDiagnosticEntry({ eventType: 'entry-pin-missing', timestamp: DISMISSED.timestamp, projectPath: '/p', pinnedId: 'x' }),
      undefined,
    );
  });

  it('refuses a dismissal with a missing or wrong field', () => {
    for (const broken of [
      { ...DISMISSED, timestamp: 7 },
      { ...DISMISSED, query: undefined },
      { ...DISMISSED, resultStatus: 'searching' },
      null,
      'path-trace-dismissed',
    ]) {
      assert.equal(parseRendererDiagnosticEntry(broken), undefined, JSON.stringify(broken));
    }
  });

  it('names exactly the events the renderer may send', () => {
    assert.deepEqual(Object.keys(RENDERER_DIAGNOSTIC_EVENTS), ['path-trace-dismissed']);
  });
});
