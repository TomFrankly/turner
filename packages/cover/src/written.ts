import type { Measure } from './lines.ts';
import type { Context2D, Rect } from './press.ts';
import { graphemes } from './text.ts';

/** A title while it is being written: every character is where it was typed, spaces at the end included. */
export interface Writing {
  text: string;
  /** Offsets in `text`, as those of an input: the same twice for a caret. */
  selection: readonly [from: number, to: number];
  /** Whether the caret is to be seen, which blinks. */
  caret: boolean;
}

/** Where the letters came to stand. Places are shares of the picture's width and height, from its upper left corner. */
export interface Written {
  /** The place between letters that is nearest to a point. */
  offsetAt(x: number, y: number): number;
  /** Where a pen would write on, at the end of the selection and on the line. */
  readonly nib: { x: number; y: number };
}

export interface WrittenLine {
  text: string;
  /** Offset of its first character. */
  from: number;
}

export interface WrittenBox {
  width: number;
  height: number;
  /** Size at which it is written as long as there is room. */
  max: number;
  /** Only below this is a word divided. */
  comfort: number;
  lines: number;
  /** Baseline to baseline, em. */
  leading: number;
}

/** The hand gets smaller in steps, not with every letter. */
const STEP = 0.86;
const LEAST = 8;

/**
 * Breaks lines so that nothing is left out, however small it has to be written. All characters of `text` are in one of
 * the lines, one after the other.
 */
export function layWriting(
  text: string,
  measure: Measure,
  box: WrittenBox,
): { lines: WrittenLine[]; size: number } {
  const known = new Map<string, number>();
  const widthOf = (word: string) => {
    let width = known.get(word);
    if (width === undefined) known.set(word, (width = measure(word)));
    return width;
  };
  for (let size = box.max; ; size *= STEP) {
    const lines = wrap(text, widthOf, box.width / size, size <= box.comfort);
    const last = size < LEAST;
    const tall = (lines?.length ?? Infinity) * box.leading * size;
    if (lines && (last || (lines.length <= box.lines && tall <= box.height)))
      return { lines, size };
  }
}

/** Undefined if a word does not fit on a line and may not be divided. */
function wrap(
  text: string,
  widthOf: Measure,
  width: number,
  divide: boolean,
): WrittenLine[] | undefined {
  const lines: WrittenLine[] = [{ text: '', from: 0 }];
  let used = 0;
  const add = (part: string, own: number) => {
    const line = lines.at(-1)!;
    if (used > 0 && used + own > width)
      lines.push({ text: part, from: line.from + line.text.length });
    else {
      line.text += part;
      own += used;
    }
    used = own;
  };
  for (const part of text.match(/\s+|\S+/g) ?? []) {
    const own = widthOf(part);
    if (/^\s/.test(part)) {
      // Spaces hang over the end of a line rather than begin the next.
      lines.at(-1)!.text += part;
      used += own;
    } else if (own <= width) add(part, own);
    else if (!divide) return undefined;
    else for (const letter of graphemes(part)) add(letter, widthOf(letter));
  }
  return lines;
}

const RIGHT_TO_LEFT =
  /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;

/** Writes into `box`, with the caret or what is selected. The font is that of `family`, and `cap` its capitals, em. */
export function write(
  ctx: Context2D,
  { text, selection, caret }: Writing,
  box: Rect & {
    max: number;
    comfort: number;
    lines: number;
    align: 'left' | 'center';
    valign?: string;
  },
  { family, cap, ink, leading }: { family: string; cap: number; ink: string; leading: number },
  picture: { width: number; height: number },
): Written {
  const use = (size: number) => (ctx.font = `${size}px ${family}`);
  const backward = RIGHT_TO_LEFT.test(text);
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.direction = backward ? 'rtl' : 'ltr';
  use(100);
  const { lines, size } = layWriting(text, (part) => ctx.measureText(part).width / 100, {
    ...box,
    leading,
  });
  use(size);
  const height = size * (cap + leading * (lines.length - 1));
  const first = box.y + (box.valign === 'middle' ? (box.height - height) / 2 : 0) + size * cap;
  const placed = lines.map((line, i) => {
    const stops = [0];
    for (const letter of graphemes(line.text)) stops.push(stops.at(-1)! + letter.length);
    const widths = stops.map((stop) => ctx.measureText(line.text.slice(0, stop)).width);
    const own = ctx.measureText(line.text.trimEnd()).width;
    const free = box.align === 'left' ? (backward ? box.width - own : 0) : (box.width - own) / 2;
    const start = box.x + free + (backward ? own : 0);
    return {
      ...line,
      stops,
      xs: widths.map((width) => start + (backward ? -width : width)),
      left: box.x + free,
      baseline: first + i * size * leading,
    };
  });
  type Placed = (typeof placed)[number];
  const xOf = (line: Placed, offset: number) => {
    const at = line.stops.findIndex((stop) => line.from + stop >= offset);
    return line.xs[at < 0 ? line.xs.length - 1 : at]!;
  };
  const [from, to] = [Math.min(...selection), Math.max(...selection)];
  const end = placed.findLast((line) => line.from <= to) ?? placed[0]!;
  const x = xOf(end, to);
  const [above, tall] = [size * (cap + 0.18), size * (cap + 0.42)];
  if (from !== to) {
    ctx.fillStyle = 'rgb(70 110 170 / 0.3)';
    for (const line of placed) {
      const last = line.from + line.text.length;
      if (last <= from || line.from >= to) continue;
      const [a, b] = [xOf(line, Math.max(from, line.from)), xOf(line, Math.min(to, last))];
      ctx.fillRect(Math.min(a, b), line.baseline - above, Math.abs(b - a), tall);
    }
  }
  ctx.fillStyle = ink;
  for (const { text: words, left, baseline } of placed)
    ctx.fillText(words.trimEnd(), left, baseline);
  const thick = Math.max(2, size * 0.07);
  if (from === to && caret) ctx.fillRect(x - thick / 2, end.baseline - above, thick, tall);
  ctx.restore();
  return {
    nib: { x: x / picture.width, y: end.baseline / picture.height },
    offsetAt(px, py) {
      const at = { x: px * picture.width, y: py * picture.height };
      const middle = (line: Placed) => Math.abs(line.baseline - (cap / 2) * size - at.y);
      const line = placed.reduce((a, b) => (middle(b) < middle(a) ? b : a));
      const near = line.xs.reduce(
        (best, each, i) => (Math.abs(each - at.x) < Math.abs(line.xs[best]! - at.x) ? i : best),
        0,
      );
      return line.from + line.stops[near]!;
    },
  };
}
