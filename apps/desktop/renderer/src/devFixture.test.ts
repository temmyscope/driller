/**
 * W-137 / W-138 / W-139: the dev scale fixture (`?fixtureNodes=N`, and the
 * DOM tests' `syntheticMap`) must exercise what it exists to profile. It made
 * no stale Node, so the staleness line never rendered at scale, and gave
 * every Node `riskSignals: []`, so neither the chip strip nor Health Audit's
 * heat bands had anything to draw.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildDirectedAdjacency, computeBlastRadiusFromAdjacency, type DeterministicRiskSignal } from '@driller/ipc-contracts';

import { generateSyntheticCodeMap } from './devFixture';
import { heatForRiskCount, riskCountForNode } from './healthAudit';

const MAP = generateSyntheticCodeMap(2_000, 2);
const deterministic = (node: (typeof MAP.nodes)[number]) =>
  node.riskSignals.filter((signal): signal is DeterministicRiskSignal => signal.family === 'deterministic');

describe('the dev scale fixture exercises what it profiles', () => {
  it('W-137: some summaries are stale, and only ready ones', () => {
    const stale = MAP.nodes.filter((node) => node.stale === true);
    assert.ok(stale.length > 0, 'at least one stale Node');
    assert.ok(stale.length < MAP.nodes.length / 4, 'a minority, not most of the map');
    assert.ok(stale.every((node) => node.summaryStatus === 'ready'), 'only a ready summary can go stale');
  });

  it('W-138: each Node’s blast radius is the real one over the fixture’s own edges', () => {
    const adjacency = buildDirectedAdjacency(MAP.nodes, MAP.edges);
    for (const node of MAP.nodes.slice(0, 200)) {
      const blast = deterministic(node).find((signal) => signal.type === 'blast-radius');
      const real = computeBlastRadiusFromAdjacency(adjacency, node.id);
      if (real === 0) {
        assert.equal(blast, undefined, `${node.id}: no signal for a Node nothing reaches`);
      } else {
        assert.equal(blast?.value, real, node.id);
      }
    }
  });

  it('W-139: Health Audit’s rows fall in more than one heat band, and some signals are severe', () => {
    // The fixture's files share one directory, so it is one card; each row is banded on its own.
    const bands = new Set(MAP.nodes.map((node) => heatForRiskCount(riskCountForNode(node))));
    assert.ok(bands.size > 1, `only ${[...bands].join(', ')}`);
    assert.ok(MAP.nodes.some((node) => deterministic(node).some((signal) => signal.severity === 'severe')));
  });

  it('is the same map every time', () => {
    assert.deepEqual(generateSyntheticCodeMap(300, 2), generateSyntheticCodeMap(300, 2));
  });
});
