import type { DisplayItem, Inline } from '@turner/core';
import type { Face } from './fonts.ts';
import type { StyledRun, TextShaper } from './text.ts';

/** Indents beside the initials that have been needed. Tracing an outline takes a millisecond. */
const shapes = new WeakMap<Face, Map<string, number[]>>();

/** A drop initial, sized to sit exactly on the grid. */
export interface Initial {
  /** Rows of text beside it. */
  lines: number;
  /** Indent of each of those rows, in points. */
  indents: number[];
  /** Characters taken off the front of the paragraph. */
  taken: number;
  /** Text left after the letter, its first words in small capitals. */
  rest: StyledRun[];
  /** Draws it with the column at `x` and the first baseline at `y`. */
  draw(x: number, y: number): DisplayItem[];
}

/** Opening punctuation, then the letter. */
const OPENING = /^([“‘"'«¡¿(—]*)(\p{L}\p{M}*)/u;

/** Rightmost ink of an outline between two heights, in font units. */
export function inkRight(path: string, yMin: number, yMax: number): number {
  let right = -Infinity;
  const see = (x: number, y: number): void => {
    if (y >= yMin && y <= yMax && x > right) right = x;
  };
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const line = (tx: number, ty: number): void => {
    const steps = 24;
    for (let i = 0; i <= steps; i++) see(x + ((tx - x) * i) / steps, y + ((ty - y) * i) / steps);
    x = tx;
    y = ty;
  };
  for (const [, command, args] of path.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const v = (args!.match(/-?[\d.]+/g) ?? []).map(Number);
    if (command === 'M') {
      [x, y] = [v[0]!, v[1]!];
      [startX, startY] = [x, y];
    } else if (command === 'L') line(v[0]!, v[1]!);
    else if (command === 'Z') line(startX, startY);
    else {
      const p = [x, y, ...v];
      const order = p.length / 2 - 1;
      for (let i = 0; i <= 16; i++) {
        // De Casteljau, whatever the order.
        const q = [...p];
        for (let k = order; k > 0; k--) {
          for (let j = 0; j < 2 * k; j++) q[j]! += ((q[j + 2]! - q[j]!) * i) / 16;
        }
        see(q[0]!, q[1]!);
      }
      [x, y] = [v[v.length - 2]!, v[v.length - 1]!];
    }
  }
  return right;
}

const capHeight = (face: Face): number => face.bounds(face.shape('H', '').glyphs[0]!).yMax;

/**
 * How many characters of the opening to set in small capitals: whole words, up to the first
 * punctuation, and not stopping on a word too slight to end on.
 */
export function leadInLength(text: string): number {
  let end = 0;
  let words = 0;
  for (const { index, 0: word } of text.matchAll(/[^ \u00a0]+/g)) {
    // A dash ends the phrase as surely as a comma does.
    const dash = word.search(/[—–]/);
    if (dash > 0) return index + dash;
    if (dash === 0) return end;
    end = index + word.length;
    words++;
    const punctuated = /[^\p{L}\p{N}]$/u.test(word);
    if (punctuated || words >= 5 || (end >= 13 && word.length > 3)) break;
  }
  return end;
}

/** Splits an initial off the paragraph, or returns null if it does not open with a letter. */
export function makeInitial(
  inlines: readonly Inline[],
  depth: number,
  shaper: TextShaper,
): Initial | null {
  const text = inlines.map((i) => i.text).join('');
  const match = OPENING.exec(text);
  if (!match || depth < 2) return null;
  let equation = 0;
  for (const inline of inlines) {
    if (inline.equation !== undefined) break;
    equation += inline.text.length;
  }
  if (equation < match[0].length) return null;
  const [, quote, letter] = match as unknown as [string, string, string];
  const { style } = shaper;
  const { fontSize, leading } = style;
  const face = shaper.face('display');
  if (!face.covers(match[0].toUpperCase())) return null;
  const body = shaper.face('roman');

  const glyph = face.shape(letter.toUpperCase(), '').glyphs[0]!;
  const box = face.bounds(glyph);
  const capTop = (capHeight(body) / body.unitsPerEm) * fontSize;
  const size = ((depth - 1) * leading + capTop) / (capHeight(face) / face.unitsPerEm);
  const scale = size / face.unitsPerEm;

  // The stem, not the serif, should look flush with the column.
  const x0 = -(box.xMin + 0.012 * face.unitsPerEm) * scale;
  const alone = /^[\s\u00a0]/.test(text.slice(match[0].length));
  const key = [letter.toUpperCase(), alone, size, depth, leading, fontSize, capTop].join(' ');
  const known = shapes.get(face) ?? new Map<string, number[]>();
  shapes.set(face, known);
  let indents = known.get(key);
  if (!indents) {
    const path = face.outline(glyph);
    const xHeight = 0.42 * fontSize;
    const widest = x0 + box.xMax * scale;
    indents = [];
    for (let row = 0; row < depth; row++) {
      // Heights above the initial's own baseline that this row's letters occupy.
      const baseline = (depth - 1 - row) * leading;
      const top = baseline + (row === 0 ? capTop : xHeight + 0.24 * fontSize);
      const ink = x0 + inkRight(path, (baseline - 0.12 * fontSize) / scale, top / scale) * scale;
      // The first row may tuck in beside an A or an L, but not so far as to look detached.
      const edge = Math.max(ink, widest - 1.1 * fontSize);
      const gap = row === 0 ? (alone ? 0.36 : 0.26) : 0.3;
      indents.push(edge + gap * fontSize);
    }
    // The other rows share one edge, never going back under an overhang such as a T's.
    indents.fill(Math.max(...indents), 1);

    known.set(key, indents);
  }

  const skip = match[0].length;
  const lead = leadInLength(text.slice(skip, equation));
  const rest: StyledRun[] = [];
  let offset = 0;
  for (const inline of inlines) {
    const cut = (from: number, to: number, caps: boolean): void => {
      const piece = inline.text.slice(Math.max(0, from - offset), Math.max(0, to - offset));
      if (!piece) return;
      const last = to - offset >= inline.text.length;
      const styles = caps ? [...(inline.styles ?? []), 'smallcaps' as const] : inline.styles;
      rest.push(
        ...shaper.fromInlines(
          [{ ...inline, break: last && inline.break, text: piece, styles }],
          shaper.body(),
        ),
      );
    };
    cut(skip, skip + lead, true);
    cut(skip + lead, Infinity, false);
    offset += inline.text.length;
  }

  return {
    lines: depth,
    indents,
    taken: skip,
    rest,
    draw(x, y) {
      const items: DisplayItem[] = [];
      if (quote) {
        // Opening quotes hang in the margin at a size between the text and the initial.
        const quoteSize = fontSize * 1.7;
        const q = face.shape(quote, '');
        const k = quoteSize / face.unitsPerEm;
        const quoteTop = face.bounds(q.glyphs[0]!).yMax * k;
        let pen = x - q.width * k - 0.05 * fontSize;
        const xs = q.advances.map((a) => {
          const at = pen;
          pen += a * k;
          return round(at);
        });
        items.push({
          type: 'glyphs',
          font: 'display',
          size: round(quoteSize),
          y: round(y - capTop + quoteTop),
          glyphs: [...q.glyphs],
          xs,
          text: quote,
        });
      }
      items.push({
        type: 'glyphs',
        font: 'display',
        size: round(size),
        y: round(y + (depth - 1) * leading),
        glyphs: [glyph],
        xs: [round(x + x0)],
        text: letter,
      });
      return items;
    },
  };
}

const round = (v: number): number => Math.round(v * 100) / 100;
