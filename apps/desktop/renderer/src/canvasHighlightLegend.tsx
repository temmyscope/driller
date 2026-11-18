/**
 * W-021: the canvas legend — what each card marking on the map means.
 *
 * A card can be changed (PR Review), on the traced route or a neighbour
 * trace, inside the blast radius, or the one last opened (W-058). Each
 * treatment carried its meaning only in the card's own text or accessible
 * name, so a reader had to infer the encoding. This lists the treatments on
 * the map right now — only those, so it never explains something the
 * engineer cannot see — each with a glyph echoing its border (hidden from
 * assistive tech, which reads the text) and one line of meaning.
 *
 * Modelled on Revealed's edge legend (`RevealEdgeLegend`). Hookless, so its
 * test renders it by calling it.
 */

/** Which treatments the map currently shows. `blastRadiusHops` is `null` when no blast radius is drawn. */
export interface CanvasHighlights {
  changed: boolean;
  traced: boolean;
  blastRadiusHops: number | null;
  lastOpened: boolean;
}

interface LegendLine {
  kind: 'changed' | 'traced' | 'blast-radius' | 'last-opened';
  glyph: string;
  text: string;
}

function legendLines({ changed, traced, blastRadiusHops, lastOpened }: CanvasHighlights): LegendLine[] {
  const lines: LegendLine[] = [];
  if (changed) {
    lines.push({ kind: 'changed', glyph: '▣', text: 'Changed: a Node this branch changes' });
  }
  if (traced) {
    lines.push({ kind: 'traced', glyph: '━', text: 'Traced: on the Path Trace route, or a neighbour shown' });
  }
  if (blastRadiusHops !== null) {
    const hops = `${blastRadiusHops} hop${blastRadiusHops === 1 ? '' : 's'}`;
    lines.push({ kind: 'blast-radius', glyph: '┅', text: `Blast radius: within ${hops} of a changed Node` });
  }
  if (lastOpened) {
    lines.push({ kind: 'last-opened', glyph: '◉', text: 'Last opened: clicking one of its edges opens the other end' });
  }
  return lines;
}

export function CanvasHighlightLegend({ highlights }: { highlights: CanvasHighlights }) {
  const lines = legendLines(highlights);
  if (lines.length === 0) {
    return null;
  }
  return (
    <ul className="code-map__highlight-legend" aria-label="Map highlights">
      {lines.map((line) => (
        <li key={line.kind}>
          <span aria-hidden="true" className={`code-map__highlight-legend-glyph code-map__highlight-legend-glyph--${line.kind}`}>
            {line.glyph}
          </span>{' '}
          {line.text}
        </li>
      ))}
    </ul>
  );
}
