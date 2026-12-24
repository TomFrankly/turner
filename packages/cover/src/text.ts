import type { Measure } from './lines.ts';

/** Fitting of any text, in any script, into a box. */

export interface TextBox {
  width: number;
  height: number;
  /** Largest and smallest size of type. */
  max: number;
  min: number;
  maxLines: number;
  /** Rather than be smaller than this, a long word is divided. By default only `min` forces it. */
  comfort?: number;
}

export interface TextShape {
  /** Height of the first line above its baseline, em. */
  ascent: number;
  /** Depth of the last line below its baseline, em. */
  descent: number;
  /** Baseline to baseline, em. */
  leading: number;
}

export interface FittedText {
  lines: string[];
  size: number;
  /** Words had to be left out. */
  cut: boolean;
}

/** A piece of a line that is never divided, and whether a space stands before it. */
interface Piece {
  text: string;
  space: boolean;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Characters as readers count them: an accented letter or a flag is one. */
export const graphemes = (text: string): string[] =>
  Array.from(segmenter.segment(text), ({ segment }) => segment);

/** Scripts written without spaces, in which a line may end almost anywhere. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\u30fc\uff00-\uff65]/u;
/** Marks that may not begin a line, and brackets that may not end one. */
const CLOSING = /^[\p{Pe}\p{Pf}\p{Po}ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々]+$/u;
const OPENING = /[\p{Ps}\p{Pi}]$/u;

/** Words that look lost at the end of a line. */
const LEANING =
  /^(?:the|an?|of|and|or|in|on|to|for|at|by|with|from|de|la|le|les|des|du|et|der|die|das|und|von|el|los|y|&|–|—)$/i;

function piecesOf(text: string): Piece[] {
  const pieces: Piece[] = [];
  for (const word of text.trim().split(/\s+/)) {
    let first = true;
    const add = (part: string) => {
      const previous = pieces.at(-1);
      if (!first && previous && (CLOSING.test(part) || OPENING.test(previous.text))) {
        previous.text += part;
      } else pieces.push({ text: part, space: first && pieces.length > 0 });
      first = false;
    };
    // Compounds, paths and file names may be divided after their punctuation.
    for (const part of word.split(/(?<=[\p{L}\p{N}][-–—/_\\]+)(?=[\p{L}\p{N}])/u)) {
      if (!UNSPACED.test(part)) add(part);
      else for (const run of runsOf(part)) add(run);
    }
  }
  return pieces;
}

/** Single characters of unspaced scripts, and whole words of any other between them. */
function runsOf(text: string): string[] {
  const runs: string[] = [];
  let open = false;
  for (const character of graphemes(text)) {
    const single = UNSPACED.test(character);
    if (open && !single) runs[runs.length - 1] += character;
    else runs.push(character);
    open = !single;
  }
  return runs;
}

const join = (pieces: readonly Piece[]) =>
  pieces.map(({ text, space }, i) => (space && i > 0 ? ' ' : '') + text).join('');

/** First-fit lines no wider than `width`, or undefined if that takes more than `limit`. */
function wrap(
  pieces: readonly Piece[],
  widths: readonly number[],
  blank: number,
  width: number,
  limit: number,
): Piece[][] | undefined {
  const lines: Piece[][] = [];
  let used = 0;
  for (const [i, piece] of pieces.entries()) {
    const own = widths[i]!;
    const gap = piece.space ? blank : 0;
    if (lines.length > 0 && used + gap + own <= width) {
      lines.at(-1)!.push(piece);
      used += gap + own;
    } else {
      if (lines.length === limit) return undefined;
      lines.push([piece]);
      used = own;
    }
  }
  return lines;
}

/** Keeps articles and prepositions with the word that follows. */
function bindLeaning(pieces: readonly Piece[]): Piece[] {
  const bound: Piece[] = [];
  for (const piece of pieces) {
    const previous = bound.at(-1);
    if (previous && piece.space && LEANING.test(previous.text)) previous.text += ` ${piece.text}`;
    else bound.push({ ...piece });
  }
  return bound;
}

/**
 * Sets text as large as a box allows, on lines of about equal length. Long words are divided and, as a last
 * resort, the end is left out, so the result always fits and is never smaller than `box.min`, unless the box is
 * lower than one line of it.
 *
 * @param measure width of a line at a size of 1
 */
export function fitText(
  text: string,
  measure: Measure,
  box: TextBox,
  shape: TextShape,
): FittedText {
  const pieces = piecesOf(text);
  const tall = (lines: number) => shape.ascent + shape.descent + shape.leading * (lines - 1);
  const blank = measure('n n') - 2 * measure('n');

  const largest = (candidates: readonly Piece[]): FittedText => {
    const widths = candidates.map((piece) => measure(piece.text));
    const longest = Math.max(...widths);
    let best: FittedText = { lines: [''], size: 0, cut: false };
    for (let count = 1; count <= Math.min(box.maxLines, candidates.length); count++) {
      if (box.height / tall(count) <= best.size) break;
      // The narrowest measure that takes no more lines gives the most even ones.
      let low = longest;
      let high = widths.reduce((sum, w) => sum + w + blank, 0);
      for (let i = 0; i < 18; i++) {
        const middle = (low + high) / 2;
        if (wrap(candidates, widths, blank, middle, count)) high = middle;
        else low = middle;
      }
      const lines = wrap(candidates, widths, blank, high, count)!.map(join);
      const size = Math.min(
        box.max,
        box.height / tall(lines.length),
        box.width / Math.max(...lines.map(measure)),
      );
      // A further line has to earn its place with noticeably larger type.
      if (size > best.size * (lines.length > best.lines.length ? 1.06 : 1)) {
        best = { lines, size, cut: false };
      }
    }
    return best;
  };

  const loose = largest(pieces);
  const bound = largest(bindLeaning(pieces));
  const whole = bound.size >= 0.88 * loose.size ? bound : loose;
  const { comfort = 0 } = box;
  if (whole.size >= box.min) {
    if (whole.size >= comfort) return whole;
    const parts = [1, 1.4, 2]
      .map((times) => pieces.flatMap((p) => divide(p, measure, box.width / (comfort * times))))
      .map(largest)
      .reduce((a, b) => (b.size > 1.1 * a.size ? b : a));
    return parts.size > 1.25 * whole.size ? parts : whole;
  }

  const least = Math.min(box.min, box.height / tall(1));
  const measureWidth = box.width / least;
  const divided = pieces.flatMap((piece) => divide(piece, measure, measureWidth));
  const smaller = largest(divided);
  if (smaller.size >= least * 0.999) return smaller;

  const room = Math.max(1, Math.floor((box.height / least - tall(1)) / shape.leading + 1.001));
  const count = Math.min(room, box.maxLines);
  return { lines: cutTo(divided, measure, blank, measureWidth, count), size: least, cut: true };
}

const ALPHABET = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
const VOWEL = /^[aeiouyàáâãäåæèéêëìíîïòóôõöøœùúûüýαεηιουωάέήίόύώаеёиоуыэюя]/i;

/** Breaks a word that is wider than a line, with hyphens where the script has them. */
function divide(piece: Piece, measure: Measure, width: number): Piece[] {
  if (measure(piece.text) <= width) return [piece];
  const parts: string[] = [];
  let rest = graphemes(piece.text);
  while (rest.length > 1 && measure(rest.join('')) > width) {
    let count = 1;
    while (count + 1 < rest.length && measure(`${rest.slice(0, count + 1).join('')}-`) <= width)
      count++;
    // Without a dictionary, a syllable most likely begins at a consonant followed by a vowel.
    for (let at = count; at > Math.max(2, count * 0.55); at--) {
      if (!VOWEL.test(rest[at]!) && VOWEL.test(rest[at + 1] ?? '') && rest.length - at > 2) {
        count = at;
        break;
      }
    }
    const hyphen = ALPHABET.test(rest[count - 1]!) && ALPHABET.test(rest[count]!) ? '-' : '';
    parts.push(rest.slice(0, count).join('') + hyphen);
    rest = rest.slice(count);
  }
  parts.push(rest.join(''));
  return parts.map((text, i) => ({ text, space: i === 0 && piece.space }));
}

function cutTo(
  pieces: readonly Piece[],
  measure: Measure,
  blank: number,
  width: number,
  count: number,
): string[] {
  const widths = pieces.map((piece) => measure(piece.text));
  const lines = wrap(pieces, widths, blank, width, Infinity)!.slice(0, count);
  const last = [...lines.pop()!];
  const ending = () => `${join(last).replace(/[\s\p{P}]+$/u, '')}…`;
  while (last.length > 1 && (measure(ending()) > width || LEANING.test(last.at(-1)!.text))) {
    last.pop();
  }
  let end = ending();
  while (measure(end) > width && end.length > 1) {
    end = `${graphemes(end).slice(0, -2).join('')}…`;
  }
  return [...lines.map(join), end];
}
