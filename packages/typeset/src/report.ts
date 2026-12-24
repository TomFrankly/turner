import type { GlyphRun, LaidOutBook, Page } from '@turner/core';
import type { Face } from './fonts.ts';
import { leftProtrusion, rightProtrusion } from './protrusion.ts';
import { pageMetrics, type BookStyle } from './style.ts';

/** A line of text as it stands on the page, measured from the glyphs rather than the plan. */
export interface MeasuredLine {
  page: number;
  /** Baseline as a line number on the grid. */
  row: number;
  /** Ink-independent edges with hanging characters counted out, in points. */
  left: number;
  right: number;
  /** Widest and narrowest word space, in ems. */
  spaces: number[];
  scaleX: number;
  text: string;
  /** The text ends here: end of a paragraph or a forced break. */
  last: boolean;
}

/** Reads the lines of the text block back from a laid-out page. */
export function measureLines(
  page: Page,
  style: BookStyle,
  faces: ReadonlyMap<string, Face>,
): MeasuredLine[] {
  const metrics = pageMetrics(style);
  const rows = new Map<number, GlyphRun[]>();
  for (const item of page.items) {
    if (item.type !== 'glyphs' || item.font === 'display' || item.font === 'mono') continue;
    const row = (item.y - metrics.firstBaseline) / metrics.leading;
    // Running heads and drop folios stand off the grid.
    if (row < -0.01 || Math.abs(row - Math.round(row)) > 0.01) continue;
    const key = Math.round(row);
    rows.set(key, [...(rows.get(key) ?? []), item]);
  }
  return [...rows].map(([row, runs]) => {
    const text = runs.map((r) => r.text).join('');
    const visible = text.replace(/\u00ad$/, '-').trimEnd();
    const spaces: number[] = [];
    let end = NaN;
    let left = 0;
    let lastAdvance = 0;
    for (const run of runs) {
      const face = faces.get(run.font)!;
      const k = (run.size / face.unitsPerEm) * (run.scaleX ?? 1);
      run.glyphs.forEach((glyph, i) => {
        const x = run.xs[i]!;
        const advance = face.advance(glyph) * k;
        if (Number.isNaN(end)) left = x + leftProtrusion(visible[0]!) * advance;
        // Kerning never opens a gap this wide, and no word space is this narrow.
        else if (x - end > 0.11 * run.size) spaces.push((x - end) / style.fontSize);
        end = x + advance;
        lastAdvance = advance;
      });
    }
    return {
      page: page.index,
      row,
      left,
      spaces,
      text,
      right: end - rightProtrusion(visible[visible.length - 1]!) * lastAdvance,
      scaleX: runs[0]!.scaleX ?? 1,
      last: /[\n\u2028]$/.test(text),
    };
  });
}

export function measureBook(
  book: LaidOutBook,
  style: BookStyle,
  faces: ReadonlyMap<string, Face>,
): MeasuredLine[] {
  return book.pages
    .filter((p) => p.kind === 'body' || p.kind === 'chapter-opening')
    .flatMap((p) => measureLines(p, style, faces).sort((a, b) => a.row - b.row));
}
