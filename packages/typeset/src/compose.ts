import type { DisplayItem, InkColor } from '@turner/core';
import { graphemes } from './fallback.ts';
import type { Hyphenator } from './hyphenate.ts';
import { Paragraph } from './paragraph.ts';
import { finish } from './steps.ts';
import type { PageMetrics } from './style.ts';
import { RunBuilder, type StyledRun, type TextShaper, type TextStyle } from './text.ts';

/** Lays out display matter: single lines and small paragraphs at given positions. */
export class DisplayComposer {
  readonly shaper: TextShaper;
  readonly metrics: PageMetrics;
  readonly #hyphenator: Hyphenator;

  constructor(shaper: TextShaper, metrics: PageMetrics, hyphenator: Hyphenator) {
    this.shaper = shaper;
    this.metrics = metrics;
    this.#hyphenator = hyphenator;
  }

  /** Baseline of grid line `n`; fractions are allowed. */
  row(n: number): number {
    return this.metrics.firstBaseline + n * this.metrics.leading;
  }

  width(text: string, style: TextStyle): number {
    return this.shaper.fragment([{ text, style }]).width - style.tracking;
  }

  /** Divides a title as `breakTitle` does, or wherever it must when a word is too wide for the room. */
  titleLines(title: string, style: TextStyle, room: number, maxLines = 4): string[] {
    const width = (text: string): number => this.width(text, style);
    const lines = breakTitle(title, room, width, maxLines);
    if (lines) return lines;
    const forced: string[] = [];
    let line = '';
    for (const word of title.split(/(?<=\s)/)) {
      if (line && width((line + word).trimEnd()) > room) {
        forced.push(line.trimEnd());
        line = '';
      }
      if (width(word.trimEnd()) <= room) line += word;
      else {
        for (const cluster of graphemes(word)) {
          if (line && width(line + cluster) > room) {
            forced.push(line);
            line = '';
          }
          line += cluster;
        }
      }
    }
    if (line.trim()) forced.push(line.trimEnd());
    return forced;
  }

  /** One line of text whose left edge, centre or right edge is at `x`. */
  line(
    text: string | StyledRun[],
    style: TextStyle,
    x: number,
    y: number,
    align: 'left' | 'center' | 'right' = 'left',
  ): DisplayItem[] {
    const runs = typeof text === 'string' ? [{ text, style }] : text;
    const fragment = this.shaper.fragment(runs);
    // Tracking after the last letter is not part of what the eye centres.
    const width = fragment.width - (runs[runs.length - 1]?.style.tracking ?? 0);
    const offset = align === 'left' ? 0 : align === 'center' ? width / 2 : width;
    const builder = new RunBuilder(y);
    builder.add(fragment, x - offset);
    builder.text('\n');
    return builder.items();
  }

  /** Sets a paragraph from the baseline `y` down and reports the baseline after its last line. */
  paragraph(
    runs: StyledRun[],
    box: { x: number; width: number },
    y: number,
    leading: number,
    align: 'justify' | 'center' | 'left' = 'justify',
  ): { items: DisplayItem[]; next: number } {
    const shape = { measure: box.width, align, left: () => 0 };
    const paragraph = finish(Paragraph.compose(runs, shape, this.shaper, this.#hyphenator));
    const count = paragraph.bestCount;
    const items: DisplayItem[] = [];
    for (let n = 0; n < count; n++) items.push(...paragraph.draw(count, n, box.x, y + n * leading));
    return { items, next: y + count * leading };
  }

  /** Parses `*emphasis*` into italic runs. */
  marked(text: string, style: TextStyle): StyledRun[] {
    return text
      .split('*')
      .map((piece, i) => ({
        text: piece,
        style: i % 2 ? { ...style, face: 'italic' as const } : style,
      }))
      .filter((r) => r.text);
  }
}

export function tint(items: DisplayItem[], color: InkColor): DisplayItem[] {
  return items.map((item) => ({ ...item, color }));
}

/** Words that should not end a line of display type. */
const WEAK = new Set(
  'a an and as at but by for from in into nor of on or the to with de des du la le les der die das und von el los y'.split(
    ' ',
  ),
);

/**
 * Divides a title into lines no wider than `room`, balanced, and preferring to break before
 * articles, conjunctions and prepositions rather than after them.
 */
export function breakTitle(
  title: string,
  room: number,
  measure: (line: string) => number,
  maxLines = 4,
): string[] | null {
  return rankTitle(title, room, measure, maxLines)?.lines ?? null;
}

/** As `breakTitle`, with a cost by which settings at different sizes can be compared. */
export function rankTitle(
  title: string,
  room: number,
  measure: (line: string) => number,
  maxLines: number,
): { lines: string[]; cost: number } | null {
  const words = title.split(/\s+/).filter(Boolean);
  let best: string[] | null = null;
  let least = Infinity;
  const target = Math.min(
    room,
    (measure(title) / Math.max(1, Math.min(maxLines, words.length))) * 1.25,
  );
  const search = (from: number, lines: string[], cost: number): void => {
    if (cost >= least) return;
    if (from === words.length) [best, least] = [lines, cost];
    if (from === words.length || lines.length === maxLines) return;
    for (let to = from + 1; to <= words.length; to++) {
      const line = words.slice(from, to).join(' ');
      const width = measure(line);
      if (width > room) break;
      const weak = to < words.length && WEAK.has(words[to - 1]!.toLowerCase());
      const raggedness = ((width - target) / room) ** 2;
      search(to, [...lines, line], cost + raggedness + 0.12 + (weak ? 1 : 0));
    }
  };
  search(0, [], 0);
  return best && { lines: best, cost: least };
}
