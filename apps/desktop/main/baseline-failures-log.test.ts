/**
 * W-131: the Graph Service reports a summary run that wrote summaries with no
 * staleness baseline (such a summary can never be checked for staleness), and
 * main writes it to the local diagnostic log — where a baseline that fails
 * for every Node, on a network mount say, shows up instead of going unseen.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { baselineFailuresLogEntry, isBaselineFailuresMessage } from './graph-service-requests';

const report = {
  type: 'graphService:baselineFailures',
  projectPath: '/Volumes/share/payments',
  summaries: 120,
  withoutBaseline: 120,
  reason: 'src/ledger.ts: EACCES: permission denied',
};

describe('W-131: summaries without a staleness baseline reach the diagnostic log', () => {
  it('the report becomes one local log entry with the counts and the reason', () => {
    assert.ok(isBaselineFailuresMessage(report));
    assert.deepEqual(baselineFailuresLogEntry(report, new Date('2026-11-23T10:00:00.000Z')), {
      eventType: 'baseline-capture-failed',
      timestamp: '2026-11-23T10:00:00.000Z',
      projectPath: '/Volumes/share/payments',
      summaries: 120,
      withoutBaseline: 120,
      reason: 'src/ledger.ts: EACCES: permission denied',
    });
  });

  it('a malformed report is not taken for one', () => {
    assert.equal(isBaselineFailuresMessage({ ...report, withoutBaseline: '120' }), false);
    assert.equal(isBaselineFailuresMessage({ ...report, projectPath: '' }), false);
    assert.equal(isBaselineFailuresMessage({ type: 'graphService:summaryProgress' }), false);
    assert.equal(isBaselineFailuresMessage(null), false);
  });
});
