import type { DisplayItem, GlyphRun } from '@turner/core';
import { graphemes, IDEOGRAPH } from './fallback.ts';
import type { Hyphenator } from './hyphenate.ts';
import {
  breakLineSteps,
  firstFit,
  type Breakpoint,
  type BrokenLine,
  type LineBreakOptions,
  type Setting,
} from './linebreak.ts';
import type { Steps } from './steps.ts';
import type { Cell, Fragment, StyledRun, TextShaper } from './text.ts';
import { RIGHT_TO_LEFT, RunBuilder } from './text.ts';

export interface ParagraphShape {
  measure: number;
  align: 'justify' | 'center' | 'left' | 'right';
  /** Space before line `n`, e.g. for an indent or beside an initial. */
  left(line: number): number;
  /** Lets unjustified text divide words, where the edge would be very uneven otherwise. */
  hyphenate?: boolean;
}

/** Asks for lines to be filled in turn instead of being weighed against each other. */
export interface Steady {
  /** Where lines after the first start and are to stay, as offsets in the text; see `Paragraph.startOf`. */
  starts: readonly number[];
}

/** The stops of a caret on one line. `ends` as in `CaretLine`. */
export interface LineStops {
  offsets: number[];
  xs: number[];
  ends?: number[];
}

/** Text between two spaces, or a part of it if it can be divided without a hyphen. */
interface Chunk {
  start: number;
  end: number;
  /** A no-break space follows. */
  tied: boolean;
  /** Cost of ending a line here, if what follows is not a space but the rest of the same text. */
  joint?: number;
}

/** Where a line may end: before character `at` of chunk `chunk`, or after the chunk. */
interface Site {
  chunk: number;
  at: number | null;
  hyphen: boolean;
}

const HYPHEN_PENALTY = 70;
/** Dividing a name is legitimate but unwelcome. */
const NAME_HYPHEN_PENALTY = 160;
const COMPOUND_PENALTY = 40;
/** Keeps "Mr." with the name, and honours no-break spaces, unless the line would gape. */
const TIE_PENALTY = 450;
/** A lone "a" or "I" at the end of a line. */
const LONE_LETTER_PENALTY = 35;

/** Text without spaces that is wider than a line: after punctuation, or anywhere at all. */
const SEAM_PENALTY = 50;
const CUT_PENALTY = 900;
/** Ragged lines would rather be short than divided. */
const RAGGED_HYPHEN_PENALTY = 420;

/** East Asian punctuation that may not start a line, and that may not end one. */
const NOT_FIRST = /^[、。，．：；？！」』）】〉》〕ー々…‥\p{Pe}\p{Pf}]/u;
const NOT_LAST = /[「『（【〈《〔\p{Ps}\p{Pi}]$/u;

const TITLES = /^[“‘(—]*(Mr|Mrs|Ms|Dr|St|Mme|Mlle|M|Messrs|Prof|Rev|Hon|Capt|Col|Gen|No|[A-Z])\.$/;
const CLOSING = /^[”’)\]!?,.;:…]/;
const OPENING = /[“‘([]$/;

/**
 * One paragraph: finds every sensible way to set it, and draws the chosen one. Lines within a
 * paragraph end only where the breaker chose or where the source forces a break.
 */
export class Paragraph {
  /** The best way to set the text in each attainable number of lines. */
  settings: ReadonlyMap<number, Setting> = new Map();
  readonly shape: ParagraphShape;
  readonly #shaper: TextShaper;
  readonly #runs: StyledRun[];
  readonly #starts: number[];
  readonly #text: string;
  readonly #chunks: Chunk[] = [];
  readonly #sites: Site[] = [];
  readonly #fragments = new Map<number, Fragment>();
  readonly #final: boolean;
  /** Lines as they were drawn last, and their stops, once `keepLines` has been called. */
  #kept: { drawn: Map<string, GlyphRun[]>; stops: Map<string, LineStops> } | undefined;

  private constructor(
    runs: StyledRun[],
    shape: ParagraphShape,
    shaper: TextShaper,
    final: boolean,
  ) {
    this.shape = shape;
    this.#shaper = shaper;
    this.#runs = runs.filter((r) => r.text);
    this.#text = this.#runs.map((r) => r.text).join('');
    this.#final = final;
    let offset = 0;
    this.#starts = this.#runs.map((r) => {
      const start = offset;
      offset += r.text.length;
      return start;
    });
  }

  /** `final` is false when a forced break, not the end of the paragraph, ends the text. */
  static *compose(
    runs: StyledRun[],
    shape: ParagraphShape,
    shaper: TextShaper,
    hyphenator: Hyphenator | null,
    final = true,
    steady?: Steady,
  ): Steps<Paragraph> {
    const paragraph = new Paragraph(runs, shape, shaper, final);
    yield* paragraph.#break(hyphenator, steady);
    return paragraph;
  }

  /**
   * Has lines remembered as they are drawn, for a text that is being edited: the same lines are then asked for again and
   * again, at other heights. What `draw` and `stops` return is shared from then on, and not to be changed.
   */
  keepLines(): void {
    this.#kept ??= { drawn: new Map(), stops: new Map() };
  }

  *#break(hyphenator: Hyphenator | null, steady?: Steady): Steps<void> {
    const { shape } = this;
    const { style } = this.#shaper;
    const size = this.#runs[0]?.style.size ?? style.fontSize;
    const justified = shape.align === 'justify';
    const divider = justified || shape.hyphenate ? hyphenator : null;
    this.#split(shape.measure - Math.max(shape.left(0), shape.left(1e6)), size, divider);
    const breaks = yield* this.#breakpoints(divider, justified ? 0 : RAGGED_HYPHEN_PENALTY);
    const options: LineBreakOptions = {
      measure: (line) => shape.measure - shape.left(line),
      space: justified
        ? {
            natural: style.wordSpace.natural * size,
            stretch: style.wordSpace.stretch * size,
            shrink: style.wordSpace.shrink * size,
          }
        : // Ragged lines absorb the slack at their end, so any length within reason will do.
          { natural: this.#ragSpace(size), stretch: shape.measure / 12, shrink: 0 },
      expansion: justified ? style.expansion : 0,
      maxConsecutiveHyphens: style.hyphenation.maxConsecutive,
      minLastLine: justified ? Math.max(2.2 * style.indent * size, shape.measure * 0.1) : 0,
      ...(justified ? {} : { tolerance: 3 }),
    };
    this.settings = steady
      ? firstFit(breaks, options, this.#sitesAt(steady.starts))
      : yield* breakLineSteps(breaks, options);
  }

  /** The breaks before the given offsets, as far as there are any. */
  #sitesAt(starts: readonly number[]): number[] {
    const found: number[] = [];
    let site = 1;
    for (const start of starts) {
      while (site < this.#sites.length && this.#after(this.#sites[site]!) < start) site++;
      if (site >= this.#sites.length || this.#after(this.#sites[site]!) !== start) break;
      found.push(site++);
    }
    return found;
  }

  /** Index in the text of the first character after a break. */
  #after({ chunk, at }: Site): number {
    return at ?? this.#chunks[chunk + 1]?.start ?? this.#text.length;
  }

  get text(): string {
    return this.#text;
  }

  /** Letterspaced text needs wider word spaces to match. */
  #ragSpace(size: number): number {
    const tracking = this.#runs[0]?.style.tracking ?? 0;
    return this.#shaper.style.wordSpace.natural * size + 1.6 * tracking;
  }

  /** The line count with the best typography, whatever the page wants. */
  get bestCount(): number {
    let best = 0;
    let least = Infinity;
    for (const [count, { demerits }] of this.settings) {
      if (demerits < least) [best, least] = [count, demerits];
    }
    return best;
  }

  #split(narrowest: number, size: number, hyphenator: Hyphenator | null): void {
    const spaces = /[ \t\r\n\u00a0]+/g;
    let start = 0;
    for (const match of this.#text.matchAll(spaces)) {
      if (match.index > start) {
        this.#token(start, match.index, narrowest, size, hyphenator);
        this.#chunks[this.#chunks.length - 1]!.tied = match[0].includes('\u00a0');
      }
      start = match.index + match[0].length;
    }
    if (start < this.#text.length) {
      this.#token(start, this.#text.length, narrowest, size, hyphenator);
    }
  }

  /** Text without spaces: one chunk, unless it is ideographic or wider than a line. */
  #token(
    start: number,
    end: number,
    narrowest: number,
    size: number,
    hyphenator: Hyphenator | null,
  ): void {
    const text = this.#text.slice(start, end);
    const ideographic = IDEOGRAPH.test(text);
    const tooWide = (): boolean =>
      text.length * size > narrowest &&
      this.#fragment(start, end).width > narrowest &&
      !(hyphenator && /^\p{L}+$/u.test(text) && hyphenator.points(text).length > 1);
    if (!ideographic && !tooWide()) {
      this.#chunks.push({ start, end, tied: false });
      return;
    }
    const clusters = graphemes(text);
    let from = start;
    let at = start;
    clusters.forEach((cluster, i) => {
      at += cluster.length;
      const next = clusters[i + 1];
      if (next === undefined) return;
      let joint: number;
      if (ideographic) {
        if (!IDEOGRAPH.test(cluster) && !IDEOGRAPH.test(next)) return;
        if (NOT_FIRST.test(next) || NOT_LAST.test(cluster)) return;
        joint = 0;
      } else joint = /[/?&=._:,;|\-–—]/.test(cluster) ? SEAM_PENALTY : CUT_PENALTY;
      this.#chunks.push({ start: from, end: at, tied: false, joint });
      from = at;
    });
    this.#chunks.push({ start: from, end, tied: false });
  }

  /** Shapes the text from `start` to `end`, across style changes. */
  #fragment(start: number, end: number, hyphen = false): Fragment {
    const key = (start * 0x100000 + end) * 2 + (hyphen ? 1 : 0);
    let fragment = this.#fragments.get(key);
    if (!fragment) {
      const pieces: StyledRun[] = [];
      for (let r = 0; r < this.#runs.length; r++) {
        const { text, style } = this.#runs[r]!;
        const from = Math.max(start - this.#starts[r]!, 0);
        const to = Math.min(end - this.#starts[r]!, text.length);
        if (from < to) pieces.push({ text: text.slice(from, to), style });
      }
      fragment = this.#shaper.fragment(pieces, hyphen ? '-' : '');
      this.#fragments.set(key, fragment);
    }
    return fragment;
  }

  *#breakpoints(hyphenator: Hyphenator | null, reluctance: number): Steps<Breakpoint[]> {
    const chunks = this.#chunks;
    const breaks: Breakpoint[] = [];
    const add = (site: Site, b: Breakpoint): void => {
      this.#sites.push(site);
      breaks.push(b);
    };
    const word = (k: number): string | undefined => {
      const c = chunks[k];
      return (
        c &&
        this.#text
          .slice(c.start, c.end)
          .toLowerCase()
          .replace(/[^\p{L}]/gu, '')
      );
    };
    const hangOf = (k: number): number => {
      const c = chunks[k];
      return c ? this.#fragment(c.start, c.end).hangLeft : 0;
    };

    add(
      { chunk: -1, at: null, hyphen: false },
      {
        endWidth: 0,
        startWidth: 0,
        endSpaces: 0,
        startSpaces: 0,
        endHang: 0,
        startHang: hangOf(0),
        penalty: 0,
        hyphen: false,
        startWord: word(0),
      },
    );
    let width = 0;
    let spaces = 0;
    for (let k = 0; k < chunks.length; k++) {
      yield;
      const { start, end, tied, joint } = chunks[k]!;
      const text = this.#text.slice(start, end);
      const whole = this.#fragment(start, end);

      for (const { at, hyphen, penalty } of divisions(text, hyphenator)) {
        const head = this.#fragment(start, start + at, hyphen);
        const tail = this.#fragment(start + at, end);
        add(
          { chunk: k, at: start + at, hyphen },
          {
            endWidth: width + head.width,
            startWidth: width + whole.width - tail.width,
            endSpaces: spaces,
            startSpaces: spaces,
            endHang: head.hangRight,
            startHang: tail.hangLeft,
            penalty: hyphen ? penalty + reluctance : penalty,
            hyphen: hyphen || text[at - 1] === '-',
          },
        );
      }

      width += whole.width;
      const atEnd = k === chunks.length - 1;
      add(
        { chunk: k, at: null, hyphen: false },
        {
          endWidth: width,
          startWidth: width,
          endSpaces: spaces,
          startSpaces: joint === undefined ? spaces + 1 : spaces,
          endHang: whole.hangRight,
          startHang: hangOf(k + 1),
          penalty: atEnd
            ? 0
            : joint !== undefined
              ? joint
              : tied || TITLES.test(text)
                ? TIE_PENALTY
                : /^[“‘(—]*[aAIO]$/.test(text)
                  ? LONE_LETTER_PENALTY
                  : 0,
          hyphen: false,
          endWord: word(k),
          startWord: word(k + 1),
        },
      );
      if (joint === undefined) spaces++;
    }
    if (chunks.length === 0) {
      add({ chunk: -1, at: null, hyphen: false }, { ...breaks[0]! });
    }
    return breaks;
  }

  /** Whether a line of a setting ends in an inserted hyphen. */
  endsInHyphen(count: number, line: number): boolean {
    return this.#sites[this.#line(count, line).to]!.hyphen;
  }

  #line(count: number, line: number): BrokenLine {
    const broken = this.settings.get(count)?.lines[line];
    if (!broken) throw new RangeError(`No line ${line} in a setting of ${count}`);
    return broken;
  }

  /** Index in the text of the first character of a line. */
  startOf(count: number, line: number): number {
    const { chunk, at } = this.#sites[this.#line(count, line).from]!;
    return at ?? this.#chunks[chunk + 1]?.start ?? 0;
  }

  /** Places the words of a line whose column has its left edge at `x`. */
  #arrange(count: number, line: number, x: number): Arrangement | null {
    const { from, to, ratio } = this.#line(count, line);
    const first = this.#sites[from]!;
    const last = this.#sites[to]!;
    const start = first.at === null ? first.chunk + 1 : first.chunk;

    const pieces: Piece[] = [];
    let glyphs = 0;
    let gaps = 0;
    for (let k = start; k <= last.chunk; k++) {
      const chunk = this.#chunks[k]!;
      const a = k === start && first.at !== null ? first.at : chunk.start;
      const partial = k === last.chunk && last.at !== null;
      const b = partial ? last.at! : chunk.end;
      const fragment = this.#fragment(a, b, partial && last.hyphen);
      const next = this.#chunks[k + 1];
      pieces.push({
        fragment,
        at: a,
        end: b,
        pen: 0,
        space: partial || !next ? '' : this.#text.slice(chunk.end, next.start),
        joined: chunk.joint !== undefined,
      });
      if (k < last.chunk && chunk.joint === undefined) gaps++;
      glyphs += fragment.width;
    }
    if (pieces.length === 0) return null;

    const { style } = this.#shaper;
    const size = this.#runs[0]!.style.size;
    const left = this.shape.left(line);
    const target = this.shape.measure - left;
    const hangLeft = pieces[0]!.fragment.hangLeft;
    const hangRight = pieces[pieces.length - 1]!.fragment.hangRight;
    const endsText = to === this.#sites.length - 1;

    let scaleX = 1;
    let space = style.wordSpace.natural * size;
    let origin = x + left;
    if (this.shape.align === 'justify') {
      origin -= hangLeft;
      // A last line keeps natural spacing unless it is too full to.
      if (!endsText || ratio < 0) {
        const clamped = Math.max(-1, Math.min(1, ratio));
        scaleX = 1 + clamped * style.expansion;
        const room = target + hangLeft + hangRight;
        if (gaps > 0) space = (room - glyphs * scaleX) / gaps;
        // A single long word has only expansion to give; an over-long one must be squeezed in.
        else if (glyphs * scaleX > room) scaleX = room / glyphs;
      }
    } else {
      space = this.#ragSpace(size);
      const free = target - glyphs - gaps * space + (this.#runs[0]!.style.tracking || 0);
      if (this.shape.align === 'center') origin += free / 2;
      else if (this.shape.align === 'right') origin += free;
    }

    const backwards = pieces.map(({ at, end }) => RIGHT_TO_LEFT.test(this.#text.slice(at, end)));
    const rightToLeft = backwards.includes(true);
    if (
      rightToLeft &&
      this.#leansRight() &&
      (this.shape.align === 'left' || (endsText && ratio >= 0))
    ) {
      const natural = glyphs * scaleX + gaps * space;
      if (this.shape.align === 'left' || this.shape.align === 'justify') {
        origin = x + this.shape.measure - natural;
      }
    }
    const order = rightToLeft
      ? visualOrder(pieces, backwards, this.#leansRight())
      : pieces.map((_, i) => i);
    let pen = origin;
    for (const [i, k] of order.entries()) {
      const piece = pieces[k]!;
      piece.pen = pen;
      const joined = piece.joined && (order[i + 1] ?? k + 1) === k + 1;
      pen += piece.fragment.width * scaleX + (joined ? 0 : space);
    }
    return { pieces, scaleX, space, endsText };
  }

  /** Whether the paragraph as a whole is in a script that runs from right to left. */
  #leansRight(): boolean {
    const letter = /\p{L}/u.exec(this.#text);
    return letter !== null && RIGHT_TO_LEFT.test(letter[0]);
  }

  /** Draws a line with the left edge of the column at `x` and the baseline at `y`. */
  draw(count: number, line: number, x: number, y: number): DisplayItem[] {
    const kept = this.#kept?.drawn;
    const key = kept && `${count} ${line} ${x}`;
    const known = kept?.get(key!);
    if (known) return known.map((run) => ({ ...run, y: round(y) }));
    const items = this.#draw(count, line, x, y);
    // Nothing else is as easily moved.
    if (
      kept &&
      items.every((item): item is GlyphRun => item.type === 'glyphs' && item.y === round(y))
    )
      kept.set(key!, items);
    return items;
  }

  #draw(count: number, line: number, x: number, y: number): DisplayItem[] {
    const arranged = this.#arrange(count, line, x);
    if (!arranged) return [];
    const { pieces, scaleX, endsText } = arranged;
    const builder = new RunBuilder(y, scaleX);
    for (const { fragment, space, pen } of pieces) {
      builder.add(fragment, pen);
      builder.text(space);
    }
    if (endsText) builder.text(this.#final ? '\n' : '\u2028');
    return builder.items();
  }

  /** Where a caret can stand on a line. Offsets are in the text of the paragraph. */
  stops(count: number, line: number, x: number): LineStops {
    const kept = this.#kept?.stops;
    if (!kept) return this.#stops(count, line, x);
    const key = `${count} ${line} ${x}`;
    let stops = kept.get(key);
    if (!stops) kept.set(key, (stops = this.#stops(count, line, x)));
    return stops;
  }

  #stops(count: number, line: number, x: number): LineStops {
    const { text } = this;
    const left = x + this.shape.left(line);
    const arranged = this.#arrange(count, line, x);
    const size = this.#runs[0]?.style.size ?? this.#shaper.style.fontSize;
    const cells: Cell[] = [];
    if (!arranged) {
      const { align, measure } = this.shape;
      const right = x + measure;
      const from = align === 'center' ? (left + right) / 2 : align === 'right' ? right : left;
      const step = align === 'left' || align === 'justify' ? this.#ragSpace(size) : 0;
      return this.#collect(this.#spaces(0, text.length, from, step), text.length, [from]);
    }
    const { pieces, scaleX, space, endsText } = arranged;
    const first = pieces[0]!;
    const backwards = this.#leansRight();
    // Spaces that open the text are not set.
    if (line === 0) {
      cells.push(
        ...this.#spaces(0, first.at, first.pen + (backwards ? first.fragment.width : 0), 0),
      );
    }
    pieces.forEach(({ fragment, at, end, pen, space: between }, i) => {
      const own = this.#shaper
        .cells(fragment)
        .filter((cell) => cell.at < end - at)
        .map(({ at: n, from, to }) => ({
          at: at + n,
          from: pen + from * scaleX,
          to: pen + to * scaleX,
        }));
      cells.push(...own);
      if (i < pieces.length - 1 && between) {
        const next = pieces[i + 1]!;
        const onwards = next.pen > pen;
        const from = onwards ? pen + fragment.width * scaleX : pen;
        const step = (onwards ? space : -space) / between.length;
        cells.push(...this.#spaces(end, between.length, from, step));
      }
    });
    const last = pieces[pieces.length - 1]!;
    let end = last.end;
    if (endsText && end < text.length) {
      const from = cells[cells.length - 1]!.to;
      const limit = x + this.shape.measure;
      const count = text.length - end;
      const step = backwards ? -space : Math.max(0, Math.min(space, (limit - from) / count));
      cells.push(...this.#spaces(end, count, from, step));
      end = text.length;
    }
    return this.#collect(cells, end, []);
  }

  #spaces(at: number, count: number, from: number, step: number): Cell[] {
    return Array.from({ length: count }, (_, i) => ({
      at: at + i,
      from: from + i * step,
      to: from + (i + 1) * step,
    }));
  }

  #collect(cells: Cell[], end: number, start: number[]): LineStops {
    const inside = this.#insideAtoms();
    const kept: Cell[] = [];
    for (const cell of cells) {
      const last = kept[kept.length - 1];
      if (last && inside.has(cell.at)) last.to = cell.to;
      else kept.push({ ...cell });
    }
    const stops: LineStops = {
      offsets: [...kept.map(({ at }) => at), end],
      xs: [
        ...kept.map(({ from }) => round(from)),
        ...(kept.length ? [round(kept.at(-1)!.to)] : start),
      ],
    };
    if (kept.some(({ to }, i) => Math.abs(round(to) - stops.xs[i + 1]!) > 0.6)) {
      stops.ends = kept.map(({ to }) => round(to));
    }
    return stops;
  }

  /** Offsets within things that an editor treats as one. */
  #insideAtoms(): Set<number> {
    const inside = new Set<number>();
    this.#runs.forEach(({ atom = 0 }, r) => {
      for (let i = 1; i < atom; i++) inside.add(this.#starts[r]! + i);
    });
    return inside;
  }
}

interface Piece {
  fragment: Fragment;
  /** Its text, as a range of that of the paragraph. */
  at: number;
  end: number;
  /** Characters between it and the next piece. */
  space: string;
  /** No space follows, though a line may be divided here. */
  joined: boolean;
  pen: number;
}

interface Arrangement {
  /** In the order of the text. */
  pieces: Piece[];
  scaleX: number;
  /** Width of a word space. */
  space: number;
  endsText: boolean;
}

/**
 * Order of words from left to right on a line that mixes directions, after the Unicode Bidirectional
 * Algorithm as far as whole words go. Words without a direction, such as numbers, go with their neighbours.
 */
function visualOrder(pieces: Piece[], backwards: boolean[], leansRight: boolean): number[] {
  const own = pieces.map(({ fragment }, i) =>
    backwards[i] ? true : /\p{L}/u.test(fragment.strips.map((s) => s.text).join('')) ? false : null,
  );
  const directions = own.map((direction, i) => {
    if (direction !== null) return direction;
    const before = own.slice(0, i).findLast((d) => d !== null) ?? leansRight;
    const after = own.slice(i).find((d) => d !== null) ?? leansRight;
    return before === after ? before : leansRight;
  });
  const groups: number[][] = [];
  directions.forEach((direction, i) => {
    if (i > 0 && directions[i - 1] === direction) groups[groups.length - 1]!.push(i);
    else groups.push([i]);
  });
  for (const group of groups) if (directions[group[0]!]) group.reverse();
  return (leansRight ? groups.reverse() : groups).flat();
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** Places inside a chunk where a line may end, in order. */
function divisions(
  text: string,
  hyphenator: Hyphenator | null,
): { at: number; hyphen: boolean; penalty: number }[] {
  const result: { at: number; hyphen: boolean; penalty: number }[] = [];
  if (text.length < 5) return result;

  for (const { index, 0: mark } of text.matchAll(/[-‐–]|—+/g)) {
    const at = index + mark.length;
    const before = text.slice(0, index);
    const after = text.slice(at);
    if (!/[\p{L}\p{N}]/u.test(before) || !after || CLOSING.test(after)) continue;
    if (OPENING.test(before)) continue;
    const dash = mark.startsWith('—');
    if (!dash && (before.length < 2 || after.length < 3)) continue;
    result.push({ at, hyphen: false, penalty: dash ? 0 : COMPOUND_PENALTY });
  }

  // A compound divides at its own hyphen only.
  if (hyphenator && !/\p{L}[-‐]\p{L}/u.test(text)) {
    for (const { index, 0: word } of text.matchAll(/\p{L}{5,}/gu)) {
      const name = /^\p{Lu}/u.test(word);
      for (const p of hyphenator.points(word)) {
        const penalty = (name ? NAME_HYPHEN_PENALTY : HYPHEN_PENALTY) + (p === 2 ? 40 : 0);
        result.push({ at: index + p, hyphen: true, penalty });
      }
    }
  }
  return result.sort((a, b) => a.at - b.at);
}
