/**
 * W-114: an advisory only reaches the renderer when its `reason` is one this
 * build knows how to word. The producer is driller's own Graph Service, so an
 * unrecognised reason means a version skew between the bundles — the renderer
 * would otherwise render an empty advisory box (`formatHardwareAdvisory`'s
 * switch had no arm for it), which is the silent-nothing this guard replaces
 * with a dropped message and a developer-visible line.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HARDWARE_ADVISORY_REASONS } from '@driller/ipc-contracts';

import { isHardwareAdvisoryPost, toRelayableHardwareAdvisory } from './hardware-advisory';

const AT = '2026-11-09T00:00:00.000Z';

function advisory(reason: unknown): unknown {
  return { type: 'graphService:hardwareAdvisory', reason, at: AT };
}

describe('toRelayableHardwareAdvisory', () => {
  it('relays an advisory for every reason the Graph Service can post, unchanged', () => {
    assert.ok(HARDWARE_ADVISORY_REASONS.length > 0, 'the union has members to post');
    for (const reason of HARDWARE_ADVISORY_REASONS) {
      const posted = advisory(reason);
      assert.deepEqual(toRelayableHardwareAdvisory(posted), posted, reason);
    }
  });

  it('drops an advisory whose reason this build has no wording for', () => {
    assert.equal(toRelayableHardwareAdvisory(advisory('thermal-throttling')), undefined);
  });

  it('drops an advisory carrying no reason at all, or one that is not a string', () => {
    assert.equal(toRelayableHardwareAdvisory({ type: 'graphService:hardwareAdvisory', at: AT }), undefined);
    assert.equal(toRelayableHardwareAdvisory(advisory(null)), undefined);
    assert.equal(toRelayableHardwareAdvisory(advisory(2)), undefined);
    assert.equal(toRelayableHardwareAdvisory(advisory({ reason: 'constrained-tier' })), undefined);
  });

  it('an advisory with a bad reason is still recognised AS an advisory, so the relay drops it instead of falling through to another handler', () => {
    assert.equal(isHardwareAdvisoryPost(advisory('thermal-throttling')), true);
    assert.equal(toRelayableHardwareAdvisory(advisory('thermal-throttling')), undefined);
  });

  it('a message of another type is not an advisory, so the relay passes it on', () => {
    assert.equal(isHardwareAdvisoryPost({ type: 'graphService:modelStatus', state: 'ready' }), false);
    assert.equal(isHardwareAdvisoryPost(null), false);
  });

  it('leaves every other message on the channel alone', () => {
    for (const other of [
      { type: 'graphService:modelStatus', state: 'ready' },
      { type: 'graphService:summaryProgress', updated: [] },
      { state: 'indexed' },
      null,
      undefined,
      'graphService:hardwareAdvisory',
    ]) {
      assert.equal(toRelayableHardwareAdvisory(other), undefined, JSON.stringify(other) ?? 'undefined');
    }
  });
});
