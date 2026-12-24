import type { GlyphRun, Page, SystemTextItem } from '@turner/core';

type Run = GlyphRun | SystemTextItem;

/**
 * The words of a page in reading order. Runs on one baseline are joined into a line; a hyphen at a line
 * end is dropped when the next line carries on in lower case.
 */
export function pageText(page: Page): string {
  const lines: { y: number; runs: Run[] }[] = [];
  for (const item of page.items) {
    if ((item.type !== 'glyphs' && item.type !== 'system-text') || !item.text.trim()) continue;
    const line = lines.at(-1);
    if (line && Math.abs(line.y - item.y) < 0.5) line.runs.push(item);
    else lines.push({ y: item.y, runs: [item] });
  }

  let text = '';
  for (const { runs } of lines) {
    const line = joinRuns(runs).trim();
    if (/[a-z]-$/.test(text) && /^[a-z]/.test(line)) text = text.slice(0, -1) + line;
    else text += (text && !/[a-z]-$/i.test(text) ? ' ' : '') + line;
  }
  return text.replaceAll('\u00ad', '').replace(/\s+/g, ' ');
}

/** Adjacent runs are one word when no visible gap separates them (a change to italics, say). */
function joinRuns(runs: Run[]): string {
  let text = '';
  let end: number | undefined;
  for (const run of runs) {
    const start = run.type === 'glyphs' ? (run.xs[0] ?? 0) : run.x;
    // The last glyph's advance is not recorded; two thirds of an em spans any single letter.
    const apart = end === undefined || start - end > run.size * 0.67;
    if (text && apart && !/\s$/.test(text) && !/^\s/.test(run.text)) text += ' ';
    text += run.text;
    // Two thirds of an em before the edge, as if this too were known only by its last letter.
    end = run.type === 'glyphs' ? run.xs.at(-1) : run.x + run.width - run.size * 0.6;
  }
  return text;
}
