/**
 * Optimal line breaking after D. E. Knuth and M. F. Plass, "Breaking Paragraphs into Lines",
 * Software: Practice and Experience 11 (1981).
 *
 * It differs from the published algorithm in what a book needs beyond a single paragraph:
 *  - it returns the best setting for *every* attainable number of lines, so that the paginator can
 *    trade a line here for a widow there;
 *  - widths come from shaping the text on each side of a break, so kerning, ligatures and hanging
 *    punctuation at the break are exact;
 *  - glyph expansion counts as stretch, alongside the word spaces;
 *  - runs of hyphens, and the same word at the edge of successive lines, are discouraged.
 */

import { finish, type Steps } from './steps.ts';

/** A place where a line may end. Widths are cumulative and leave word spaces out. */
export interface Breakpoint {
  /** Width of everything up to here if the line ends here, hyphen included. */
  endWidth: number;
  /** Width of everything before the text that starts the next line. */
  startWidth: number;
  /** Word spaces before the end of this line, and before the start of the next. */
  endSpaces: number;
  startSpaces: number;
  /** How far the last character hangs out, and the first character of the next line. */
  endHang: number;
  startHang: number;
  /** Cost of breaking here. */
  penalty: number;
  /** The line ends in a hyphen that the author did not write. */
  hyphen: boolean;
  /** Words at the end of this line and the start of the next, to spot repetition. */
  endWord?: string;
  startWord?: string;
}

export interface LineBreakOptions {
  /** Room for text on line `n` (0-based), hanging excluded. */
  measure(line: number): number;
  /** Natural width, stretch and shrink of one word space. */
  space: { natural: number; stretch: number; shrink: number };
  /** Fraction by which glyphs may widen or narrow. */
  expansion: number;
  maxConsecutiveHyphens: number;
  /** A last line shorter than this looks like a fragment. */
  minLastLine: number;
  /** Largest adjustment ratio admitted before falling back to looser settings. */
  tolerance?: number;
}

export interface BrokenLine {
  /** Index into the breakpoints of the break that starts the line. */
  from: number;
  to: number;
  /** Adjustment ratio: 0 natural, -1 fully shrunk, 1 fully stretched. */
  ratio: number;
}

export interface Setting {
  lines: BrokenLine[];
  demerits: number;
}

interface Node {
  at: number;
  line: number;
  fitness: number;
  hyphens: number;
  demerits: number;
  ratio: number;
  previous: Node | null;
}

const FITNESS_DEMERITS = 3000;
const DOUBLE_HYPHEN_DEMERITS = 4000;
const PENULTIMATE_HYPHEN_DEMERITS = 60000;
const REPEATED_WORD_DEMERITS = 2500;
const SHORT_LAST_LINE_DEMERITS = 30000;
const OVERFULL = 1e7;
/** Penalty of a break to be used only when there is no other, such as inside a word. */
const DESPERATE = 800;
/** Settings this many lines longer or shorter than the best so far are given up. */
const MAX_LINES_ASTRAY = 12;

const fitnessClass = (ratio: number): number =>
  ratio < -0.5 ? 0 : ratio <= 0.5 ? 1 : ratio <= 1 ? 2 : 3;

/**
 * Breaks a paragraph. `breaks[0]` is the start of the text (only its `start*` fields matter) and
 * the last entry its end. Returns settings by line count; there is always at least one.
 */
export function breakLines(breaks: Breakpoint[], options: LineBreakOptions): Map<number, Setting> {
  return finish(breakLineSteps(breaks, options));
}

/** `breakLines`, pausing after each breakpoint. */
export function* breakLineSteps(
  breaks: Breakpoint[],
  options: LineBreakOptions,
): Steps<Map<number, Setting>> {
  const base = options.tolerance ?? 1.25;
  for (const tolerance of [base, base * 2, base * 5]) {
    const settings = yield* attempt(breaks, options, tolerance, false);
    if (settings.size > 0) return settings;
  }
  return yield* attempt(breaks, options, Infinity, true);
}

function* attempt(
  breaks: Breakpoint[],
  options: LineBreakOptions,
  tolerance: number,
  emergency: boolean,
): Steps<Map<number, Setting>> {
  const { space, expansion } = options;
  const last = breaks.length - 1;
  let active: Node[] = [
    { at: 0, line: 0, fitness: 1, hyphens: 0, demerits: 0, ratio: 0, previous: null },
  ];

  for (let b = 1; b <= last; b++) {
    yield;
    const end = breaks[b]!;
    const final = b === last;
    const best = new Map<number, Node>();
    const survivors: Node[] = [];

    for (const node of active) {
      const start = breaks[node.at]!;
      const target = options.measure(node.line);
      const glyphs = end.endWidth - start.startWidth;
      const spaces = end.endSpaces - start.startSpaces;
      const natural = glyphs + spaces * space.natural - start.startHang - end.endHang;
      const shrink = spaces * space.shrink + glyphs * expansion;
      const slack = target - natural;

      let ratio: number;
      if (slack < 0) ratio = shrink > 0 ? slack / shrink : -Infinity;
      else if (final) ratio = 0;
      else {
        const stretch = spaces * space.stretch + glyphs * expansion;
        ratio = stretch > 0 ? slack / stretch : Infinity;
      }

      // Widths grow almost monotonically from break to break; the margin covers a hyphenated
      // fragment being wider than the word it came from.
      if (-slack - shrink <= target * 0.1) survivors.push(node);

      let badness: number;
      if (ratio < -1 - 1e-9) {
        if (!emergency) continue;
        // Overfull: only when nothing else is in reach, and by as little as possible.
        badness = OVERFULL * (1 - slack / target);
        ratio = -1;
      } else if (ratio > tolerance) {
        continue;
      } else {
        badness = emergency ? Math.min(1e4, 100 * ratio ** 3) : 100 * Math.abs(ratio) ** 3;
      }

      const hyphens = end.hyphen ? node.hyphens + 1 : 0;
      if (hyphens > options.maxConsecutiveHyphens && !emergency) continue;

      const fitness = fitnessClass(ratio);
      let demerits = (10 + badness) ** 2 + Math.sign(end.penalty) * end.penalty ** 2;
      if (Math.abs(fitness - node.fitness) > 1) demerits += FITNESS_DEMERITS;
      if (hyphens > 1) demerits += DOUBLE_HYPHEN_DEMERITS;
      if (start.startWord !== undefined && node.previous) {
        const before = breaks[node.previous.at]!;
        if (start.startWord === before.startWord) demerits += REPEATED_WORD_DEMERITS;
        if (start.endWord === end.endWord) demerits += REPEATED_WORD_DEMERITS;
      }
      if (final && node.line > 0) {
        if (start.hyphen) demerits += PENULTIMATE_HYPHEN_DEMERITS;
        const short = 1 - natural / options.minLastLine;
        if (short > 0) demerits += SHORT_LAST_LINE_DEMERITS * (0.3 + short);
      }
      demerits += node.demerits;

      const line = node.line + 1;
      const key = line * 64 + fitness * 16 + Math.min(hyphens, 15);
      const rival = best.get(key);
      if (!rival || demerits < rival.demerits) {
        best.set(key, { at: b, line, fitness, hyphens, demerits, ratio, previous: node });
      }
    }

    if (final) return collect(best.values());

    // Of nodes that differ only in fitness or hyphens, drop those that cannot recover.
    const cheapest = new Map<number, number>();
    for (const n of best.values()) {
      cheapest.set(n.line, Math.min(cheapest.get(n.line) ?? Infinity, n.demerits));
    }
    for (const n of best.values()) {
      const slackAllowed = 2 * FITNESS_DEMERITS + 2 * DOUBLE_HYPHEN_DEMERITS;
      if (n.demerits <= cheapest.get(n.line)! + slackAllowed) survivors.push(n);
    }
    // The range of line counts widens with the length of the text. Nobody wants the extremes, and
    // carrying them would make the time taken grow with the square of the length.
    let leader = survivors[0];
    for (const n of survivors) if (n.demerits < leader!.demerits) leader = n;
    active = survivors.filter((n) => Math.abs(n.line - leader!.line) <= MAX_LINES_ASTRAY);
    if (active.length === 0) return new Map();
  }
  return new Map();
}

/**
 * Fills one line after the other, so that text added at the end leaves the lines above it alone. `held`
 * gives breaks to keep, by line, from an earlier setting; the first that is missing ends them.
 */
export function firstFit(
  breaks: Breakpoint[],
  options: LineBreakOptions,
  held: readonly number[] = [],
): Map<number, Setting> {
  const { space, expansion } = options;
  const last = breaks.length - 1;
  const lines: BrokenLine[] = [];
  let keeping = true;
  for (let from = 0; from < last;) {
    const start = breaks[from]!;
    const target = options.measure(lines.length);
    const slackAt = (to: number): number => {
      const end = breaks[to]!;
      const glyphs = end.endWidth - start.startWidth;
      const spaces = end.endSpaces - start.startSpaces;
      return target - glyphs - spaces * space.natural + start.startHang + end.endHang;
    };
    let to = keeping ? (held[lines.length] ?? -1) : -1;
    if (to <= from || to >= last) {
      keeping = false;
      let emergency = -1;
      to = -1;
      for (let b = from + 1; b <= last; b++) {
        const { hyphen, penalty } = breaks[b]!;
        if (hyphen && b < last) continue;
        // The margin forgives rounding.
        if (slackAt(b) < -0.01) break;
        if (penalty < DESPERATE) to = b;
        else emergency = b;
      }
      if (to < 0) to = emergency > 0 ? emergency : from + 1;
    }
    const slack = slackAt(to);
    const glyphs = breaks[to]!.endWidth - start.startWidth;
    const spaces = breaks[to]!.endSpaces - start.startSpaces;
    const stretch = spaces * space.stretch + glyphs * expansion;
    const shrink = spaces * space.shrink + glyphs * expansion;
    const ratio =
      slack < 0
        ? shrink > 0
          ? Math.max(-1, slack / shrink)
          : -1
        : to === last
          ? 0
          : slack / stretch;
    lines.push({ from, to, ratio });
    from = to;
  }
  return new Map([[lines.length, { lines, demerits: 0 }]]);
}

function collect(ends: Iterable<Node>): Map<number, Setting> {
  const byCount = new Map<number, Node>();
  for (const n of ends) {
    const rival = byCount.get(n.line);
    if (!rival || n.demerits < rival.demerits) byCount.set(n.line, n);
  }
  const settings = new Map<number, Setting>();
  for (const [count, end] of byCount) {
    const lines: BrokenLine[] = [];
    for (let n = end; n.previous; n = n.previous) {
      lines.push({ from: n.previous.at, to: n.at, ratio: n.ratio });
    }
    settings.set(count, { lines: lines.reverse(), demerits: end.demerits });
  }
  return settings;
}
