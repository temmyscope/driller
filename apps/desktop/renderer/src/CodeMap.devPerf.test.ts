/**
 * W-140: the dev fixture's latency timing covers the Source pill again.
 * Card clicks are timed until Node detail opens; the Source pill skipped
 * that path, so its click-to-response time went unmeasured. The fixture's
 * files back nothing on disk, so a source view that ends in its error state
 * has still responded — only "still loading" has not.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sourceViewResponded } from './CodeMap';

const NODE = { file: 'fixtures/module-1.ts', startLine: 3, endLine: 7, label: 'syntheticNode60' };

describe('W-140: when a Source pill click has been answered', () => {
  it('not while the source is loading, or before anything was asked', () => {
    assert.equal(sourceViewResponded({ status: 'closed' }), false);
    assert.equal(sourceViewResponded({ status: 'loading', node: NODE }), false);
  });

  it('once the source is shown, or its error is — a fixture file backs nothing on disk', () => {
    assert.equal(sourceViewResponded({ status: 'open', node: NODE, content: 'export function f() {}' }), true);
    assert.equal(sourceViewResponded({ status: 'error', node: NODE, message: 'ENOENT' }), true);
  });
});
