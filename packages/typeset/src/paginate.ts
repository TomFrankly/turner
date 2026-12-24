import type { DisplayItem } from '@turner/core';
import type { Steps } from './steps.ts';

/**
 * Chapter pagination by dynamic programming, in the spirit of M. F. Plass, "Optimal Pagination
 * Techniques for Automatic Typesetting Systems" (1981). A chapter is a list of blocks measured in
 * whole lines of the baseline grid. Every paragraph may offer several line counts, and every
 * spread may run a line long or short as long as both of its pages do; the cheapest combination
 * over the whole chapter wins.
 */
export interface FlowBlock {
  /** `space` disappears at the head of a page and is cut off at the foot. */
  kind: 'text' | 'space';
  /** Ways to set the block. Cost is comparable to line-breaking demerits. */
  options: { lines: number; cost: number }[];
  /** Fewest lines that may stand alone at the foot and head of a page. */
  minHead: number;
  minTail: number;
  /** The next block must begin on the same page; `firm` looks past any space between them. */
  keepWithNext?: boolean | 'firm';
  /** Never divided. It must fit on a page. */
  whole?: boolean;
  /** Cost of each line left blank by moving the block to the next page; high unless given. */
  moveCost?: number;
  /** The space carries meaning, so it should not fall where nobody can see it. */
  visibleSpace?: boolean;
  /** Whether a line ends in a hyphen, which should not hang over a page turn. */
  endsInHyphen?(option: number, line: number): boolean;
  /** Position in the section's text of the first character of a line. */
  offsetAt?(option: number, line: number): number;
  /** Drawn this far below the grid, in points, except at the head of a page. */
  shift?: number;
  /** Draws one line; `x` is the left edge of the text block and `y` the line's baseline. */
  draw?(option: number, line: number, x: number, y: number): DisplayItem[];
}

export interface Placement {
  block: number;
  option: number;
  from: number;
  to: number;
  /** Grid line of the page on which line `from` stands. */
  at: number;
}

export interface PlannedPage {
  depth: number;
  used: number;
  placements: Placement[];
}

export interface PaginateOptions {
  /** Lines on a full page. */
  lines: number;
  startsOn: 'recto' | 'verso';
  /** Depth already set by the page facing the first one. */
  firstDepth?: number;
  minLastPage?: number;
}

const DEPTH_COST: readonly (readonly [delta: number, cost: number])[] = [
  [0, 0],
  [-1, 5000],
  [1, 7000],
  [-2, 6e4],
];
/** Far above any paragraph cost: these happen only when nothing else is possible. */
const STRANDED_LINE_COST = 4e5;
const SHORT_PAGE_COST = 5e5;
const KEEP_COST = 6e5;
const FIRM_KEEP_COST = 3e6;
const STUB_COST = 1.5e4;
const LOST_SPACE_COST = 6e4;
const HYPHEN_AT_TURN_COST = 1.2e4;
const HYPHEN_AT_SPREAD_COST = 5e3;

interface State {
  used: number;
  verso: boolean;
  depth: number;
  cost: number;
  previous: State | null;
  /** What was done to get here: the block's option, and where pages ended inside it. */
  option: number;
  cuts: Cut[];
}

interface Cut {
  /** Lines of the block placed when the page ended. */
  after: number;
  /** Depth of the page that follows. */
  depth: number;
}

/** Runs in steps; see `Steps`. */
export function* paginate(blocks: FlowBlock[], options: PaginateOptions): Steps<PlannedPage[]> {
  const { lines: full, startsOn, firstDepth, minLastPage = 6 } = options;
  const startVerso = startsOn === 'verso';
  const depths = DEPTH_COST.map(([delta, cost]) => [full + delta, cost] as const);

  let states = new Map<number, State>();
  const keep = (into: Map<number, State>, s: State): void => {
    const key = (s.used * 8 + (s.depth - full + 2) * 2 + (s.verso ? 1 : 0)) | 0;
    const rival = into.get(key);
    if (!rival || s.cost < rival.cost) into.set(key, s);
  };
  for (const [depth, cost] of depths) {
    // An opening carries its folio at the foot and has no room for an extra line.
    if (firstDepth === undefined ? depth > full : depth !== firstDepth) continue;
    keep(states, { used: 0, verso: startVerso, depth, cost, previous: null, option: 0, cuts: [] });
  }
  if (states.size === 0) return yield* paginate(blocks, { ...options, firstDepth: undefined });

  let firm = false;
  for (const [b, block] of blocks.entries()) {
    const next = new Map<number, State>();
    const held = firm ? FIRM_KEEP_COST : b > 0 && blocks[b - 1]!.keepWithNext ? KEEP_COST : 0;
    if (block.kind !== 'space') firm = block.keepWithNext === 'firm';

    for (const origin of states.values()) {
      yield;
      block.options.forEach((choice, option) => {
        const total = choice.lines;
        const done = (s: Omit<State, 'previous' | 'option'>): void =>
          keep(next, { ...s, previous: origin, option });

        if (block.kind === 'space') {
          const used = origin.used === 0 ? 0 : Math.min(origin.depth, origin.used + total);
          const lost = block.visibleSpace && (used === 0 || used === origin.depth);
          done({ ...origin, used, cost: origin.cost + (lost ? LOST_SPACE_COST : 0), cuts: [] });
          return;
        }

        const place = (
          placed: number,
          used: number,
          verso: boolean,
          depth: number,
          cost: number,
          cuts: Cut[],
        ): void => {
          const rest = total - placed;
          const room = depth - used;
          if (rest <= room || (block.whole && used === 0)) {
            done({ used: Math.min(depth, used + rest), verso, depth, cost, cuts });
            // Moving on early is only worth weighing before the block has begun.
            if (placed > 0 || used === 0) return;
          }
          const tried = new Set<number>();
          const fits = block.whole
            ? [0]
            : placed === 0
              ? [room, room - 1, room - 2, 0]
              : [room, room - 1, room - 2];
          for (const fit of fits) {
            if (fit < 0 || fit >= rest || tried.has(fit)) continue;
            if (fit === 0 && (used === 0 || placed > 0)) continue;
            tried.add(fit);
            const blank = fit === 0 ? (block.moveCost ?? SHORT_PAGE_COST) : SHORT_PAGE_COST;
            let penalty = (room - fit) * blank;
            const after = placed + fit;
            if (after === 0) {
              penalty += held;
            } else {
              if (placed === 0 && fit < block.minHead) penalty += STRANDED_LINE_COST;
              if (rest - fit < block.minTail) penalty += STRANDED_LINE_COST;
              if (block.endsInHyphen?.(option, after - 1)) {
                penalty += verso ? HYPHEN_AT_SPREAD_COST : HYPHEN_AT_TURN_COST;
              }
            }
            // A recto shares the depth of the verso it faces; a new spread may choose.
            if (verso) {
              place(after, 0, false, depth, cost + penalty, [...cuts, { after, depth }]);
            } else {
              for (const [d, extra] of depths) {
                place(after, 0, true, d, cost + penalty + extra, [...cuts, { after, depth: d }]);
              }
            }
          }
        };
        place(0, origin.used, origin.verso, origin.depth, origin.cost + choice.cost, []);
      });
    }
    states = next;
  }

  let best: State | null = null;
  let least = Infinity;
  for (const s of states.values()) {
    const cost = s.cost + Math.max(0, minLastPage - s.used) * STUB_COST;
    if (cost < least) [best, least] = [s, cost];
  }
  return trace(blocks, best!);
}

function trace(blocks: FlowBlock[], end: State): PlannedPage[] {
  const path: State[] = [];
  let first = end;
  for (let s: State = end; s.previous; s = s.previous) {
    path.push(s);
    first = s.previous;
  }
  path.reverse();

  let page: PlannedPage = { depth: first.depth, used: 0, placements: [] };
  const pages = [page];
  path.forEach((state, block) => {
    const { option, cuts } = state;
    const total = blocks[block]!.options[option]!.lines;
    if (blocks[block]!.kind === 'space') {
      page.used = state.used;
      return;
    }
    let from = 0;
    const put = (to: number): void => {
      if (to > from) page.placements.push({ block, option, from, to, at: page.used });
      page.used += to - from;
      from = to;
    };
    for (const cut of cuts) {
      put(cut.after);
      page = { depth: cut.depth, used: 0, placements: [] };
      pages.push(page);
    }
    put(total);
  });
  return pages;
}
