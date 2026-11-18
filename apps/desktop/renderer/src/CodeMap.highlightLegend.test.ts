/**
 * W-021 / W-022: the map's markings say what they mean.
 *
 * W-021: the canvas draws a card changed, on a traced route, in a blast
 * radius, or last opened, and nothing said which treatment was which. A
 * legend now lists the ones on the map at that moment — only those, so it
 * never explains something the engineer cannot see.
 *
 * W-022: Health Audit names each module's band ("hot · 7 signals…") but
 * nothing said where one band ends and the next begins. Its legend states
 * the thresholds, built from the same banding the cards use.
 *
 * Both are hookless and are rendered by calling them (`testRender.ts`).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CanvasHighlightLegend, HealthHeatLegend, heatForRiskCount } from './CodeMap';
import { renderTree, textOf } from './testRender';

const NONE = { changed: false, traced: false, blastRadiusHops: null, lastOpened: false };

/** The legend's lines as read aloud: glyphs are hidden from assistive tech. */
function spokenLines(rendered: unknown): string[] {
  const items = renderTree(rendered).filter((element) => element.type === 'li');
  return items.map((item) =>
    renderTree(item.props.children)
      .filter((element) => element.props['aria-hidden'] === 'true')
      .reduce((text, hidden) => text.replace(textOf(hidden), ''), textOf(item))
      .trim(),
  );
}

describe('W-021: the canvas legend explains what is on the map now', () => {
  it('says nothing when nothing on the map is marked', () => {
    assert.equal(CanvasHighlightLegend({ highlights: NONE }), null);
  });

  it('explains the last-opened mark once a Node has been opened', () => {
    assert.deepEqual(spokenLines(CanvasHighlightLegend({ highlights: { ...NONE, lastOpened: true } })), [
      'Last opened: clicking one of its edges opens the other end',
    ]);
  });

  it('in a PR review with a traced route and a blast radius, explains all four, each with its own glyph', () => {
    const legend = CanvasHighlightLegend({ highlights: { changed: true, traced: true, blastRadiusHops: 2, lastOpened: true } });
    assert.deepEqual(spokenLines(legend), [
      'Changed: a Node this branch changes',
      'Traced: on the Path Trace route, or a neighbour shown',
      'Blast radius: within 2 hops of a changed Node',
      'Last opened: clicking one of its edges opens the other end',
    ]);
    const glyphs = renderTree(legend).filter((element) => element.props['aria-hidden'] === 'true').map(textOf);
    assert.equal(new Set(glyphs).size, 4, 'four distinct glyphs, never colour alone');
  });

  it('says "1 hop", not "1 hops"', () => {
    assert.deepEqual(spokenLines(CanvasHighlightLegend({ highlights: { ...NONE, blastRadiusHops: 1 } })), [
      'Blast radius: within 1 hop of a changed Node',
    ]);
  });
});

describe('W-022: Health Audit says where each heat band begins', () => {
  it('names every band with the signal counts it covers', () => {
    assert.equal(
      textOf(HealthHeatLegend()),
      'Heat counts the signals on a module’s worst Node: hot 6+, warm 3–5, cool 1–2, healthy 0. Modules with severe signals come first.',
    );
  });

  it('states the same thresholds the cards are banded by', () => {
    const text = textOf(HealthHeatLegend());
    for (const [count, band] of [[0, 'healthy'], [1, 'cool'], [2, 'cool'], [3, 'warm'], [5, 'warm'], [6, 'hot'], [9, 'hot']] as const) {
      assert.equal(heatForRiskCount(count), band, `${count} signals band as ${band}`);
    }
    assert.match(text, /hot 6\+, warm 3–5, cool 1–2, healthy 0/);
  });
});
