import type { DisplayItem } from '@turner/core';
import type { PageCarets } from './carets.ts';
import type { Source } from './memory.ts';
import type { Paragraph } from './paragraph.ts';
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
  /** The rest is there only in a layout for editing. This is what `draw` is to ink. */
  carets?(option: number, line: number, x: number, y: number): Omit<PageCarets, 'left'>;
  /** The same for blocks that are drawn the same. */
  stamp?: string;
  source?: Source;
  paragraph?: Paragraph;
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
  cuts: CutList;
}

interface Cut {
  /** Lines of the block placed when the page ended. */
  after: number;
  /** Depth of the page that follows. */
  depth: number;
}

/** A page break inside a block, or the place where the block begins. */
interface Break {
  /** Lines of the block set before it. */
  placed: number;
  /** Lines already on the page. */
  used: number;
  verso: boolean;
  depth: number;
  cost: number;
  /** The breaks before this one inside the block, the latest first. */
  cuts: CutList;
}

type CutList = (Cut & { before: CutList }) | null;

/** Blocks deeper than this many pages are searched twice, to know what to pass over; see `cheapestBreaks`. */
const DEEP = 2;
/** Breaks considered between one pause and the next. */
const STRIDE = 100;

/** Runs in steps; see `Steps`. */
export function* paginate(blocks: FlowBlock[], options: PaginateOptions): Steps<PlannedPage[]> {
  const { lines: full, startsOn, firstDepth, minLastPage = 6 } = options;
  const startVerso = startsOn === 'verso';
  const depths = DEPTH_COST.map(([delta, cost]) => [full + delta, cost] as const);

  let states = new Map<number, State>();
  const placeOf = (used: number, depth: number, verso: boolean): number =>
    (used * 8 + (depth - full + 2) * 2 + (verso ? 1 : 0)) | 0;
  /** Whether nothing as cheap has got to this place. Asked before a state is made, as few are ever kept. */
  const isBetter = (
    into: Map<number, State>,
    used: number,
    depth: number,
    verso: boolean,
    cost: number,
  ): boolean => {
    const rival = into.get(placeOf(used, depth, verso));
    return !rival || cost < rival.cost;
  };
  const keep = (into: Map<number, State>, s: State): void => {
    if (isBetter(into, s.used, s.depth, s.verso, s.cost))
      into.set(placeOf(s.used, s.depth, s.verso), s);
  };
  for (const [depth, cost] of depths) {
    // An opening carries its folio at the foot and has no room for an extra line.
    if (firstDepth === undefined ? depth > full : depth !== firstDepth) continue;
    keep(states, {
      used: 0,
      verso: startVerso,
      depth,
      cost,
      previous: null,
      option: 0,
      cuts: null,
    });
  }
  if (states.size === 0) return yield* paginate(blocks, { ...options, firstDepth: undefined });

  let firm = false;
  for (const [b, block] of blocks.entries()) {
    const next = new Map<number, State>();
    const held = firm ? FIRM_KEEP_COST : b > 0 && blocks[b - 1]!.keepWithNext ? KEEP_COST : 0;
    if (block.kind !== 'space') firm = block.keepWithNext === 'firm';

    if (block.kind === 'space') {
      yield;
      for (const origin of states.values()) {
        for (const [option, { lines }] of block.options.entries()) {
          const used = origin.used === 0 ? 0 : Math.min(origin.depth, origin.used + lines);
          const lost = block.visibleSpace && (used === 0 || used === origin.depth);
          const cost = origin.cost + (lost ? LOST_SPACE_COST : 0);
          const { verso, depth } = origin;
          if (isBetter(next, used, depth, verso, cost))
            keep(next, { used, verso, depth, cost, previous: origin, option, cuts: null });
        }
      }
      states = next;
      continue;
    }

    /** Every way to end the page on which the text stands at `from`, the likeliest first. */
    const breaksAfter = (from: Break, option: number): Break[] => {
      const { placed, used, verso, depth, cost, cuts } = from;
      const rest = block.options[option]!.lines - placed;
      const room = depth - used;
      const found: Break[] = [];
      // Fill the page, leave a line or two of it blank, or move the block to the next.
      for (let i = block.whole || rest <= room - 2 ? 3 : 0; i < 4; i++) {
        const fit = i === 3 ? 0 : room - i;
        if (fit < 0 || fit >= rest || (i === 3 && !block.whole && room <= 2)) continue;
        if (fit === 0 && (used === 0 || placed > 0)) continue;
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
        const turn = (depth: number, extra: number): void => {
          // Moved on as a whole, the block ends there if it fits: known now, if another way has been cheaper.
          if (
            after === 0 &&
            rest <= depth &&
            !isBetter(next, rest, depth, !verso, cost + penalty + extra)
          )
            return;
          found.push({
            placed: after,
            used: 0,
            verso: !verso,
            depth,
            cost: cost + penalty + extra,
            cuts: { after, depth, before: cuts },
          });
        };
        // A recto shares the depth of the verso it faces; a new spread may choose.
        if (verso) turn(depth, 0);
        else for (const [d, extra] of depths) turn(d, extra);
      }
      return found;
    };
    // The rest of the block is set here. Moving on early is only worth weighing before it has begun.
    const fitsHere = ({ placed, used, depth }: Break, option: number): boolean =>
      block.options[option]!.lines - placed <= depth - used || (!!block.whole && used === 0);
    const isSettled = (at: Break, option: number): boolean =>
      fitsHere(at, option) && (at.placed > 0 || at.used === 0);
    // What follows a break does not depend on what came before it, so only the cheapest way to each
    // is pursued. Trying them all would take a time that grows exponentially with the pages filled.
    const keyOf = ({ placed, depth, verso }: Break, option: number): number =>
      ((placed * 8 + depth - full + 2) * 2 + (verso ? 1 : 0)) * block.options.length + option;
    const start = ({ used, verso, depth, cost }: State, choice: { cost: number }): Break => ({
      placed: 0,
      used,
      verso,
      depth,
      cost: cost + choice.cost,
      cuts: null,
    });

    /**
     * The least cost of each break, found from the head of the block to its foot. Knowing it, the search
     * below visits each break twice at most, however deep the block is. It alone decides between equals.
     */
    const cheapest = new Map<number, number>();
    if (block.options.some(({ lines }) => lines > DEEP * full)) {
      for (const [option, choice] of block.options.entries()) {
        const waiting: Map<number, Break>[] = [];
        const consider = (from: Break): void => {
          if (isSettled(from, option)) return;
          for (const to of breaksAfter(from, option)) {
            const key = keyOf(to, option);
            if (to.cost >= (cheapest.get(key) ?? Infinity)) continue;
            cheapest.set(key, to.cost);
            (waiting[to.placed] ??= new Map()).set(key, to);
          }
        };
        for (const origin of states.values()) {
          yield;
          consider(start(origin, choice));
        }
        for (let placed = 0; placed < waiting.length; placed++) {
          if (!waiting[placed]) continue;
          yield;
          for (const from of waiting[placed]!.values()) consider(from);
        }
      }
    }

    const reached = new Map<number, number>();
    let visits = 0;
    yield;
    for (const origin of states.values()) {
      for (const [option, choice] of block.options.entries()) {
        const { lines } = choice;
        const pending = [start(origin, choice)];
        for (let at = pending.pop(); at; at = pending.pop()) {
          if (++visits % STRIDE === 0) yield;
          if (at.placed > 0) {
            const key = keyOf(at, option);
            const best = reached.get(key);
            // The first way there is followed whatever it costs: the order of `next` decides later ties.
            if (best !== undefined && at.cost >= best) continue;
            if (best !== undefined && at.cost > (cheapest.get(key) ?? Infinity)) continue;
            reached.set(key, at.cost);
          }
          if (fitsHere(at, option)) {
            const { verso, depth, cost, cuts } = at;
            const used = Math.min(depth, at.used + lines - at.placed);
            if (isBetter(next, used, depth, verso, cost))
              keep(next, { used, verso, depth, cost, previous: origin, option, cuts });
          }
          if (!isSettled(at, option)) pending.push(...breaksAfter(at, option).reverse());
        }
      }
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

/**
 * Fills one page after the other, as a hand does. Pages stay as they are when text is added after them.
 * `kept` are pages to go on from: those of an earlier plan as far as its first `same` blocks reach.
 */
export function fillPages(
  blocks: readonly FlowBlock[],
  lines: number,
  kept: { planned: readonly PlannedPage[]; same: number } = { planned: [], same: 0 },
): PlannedPage[] {
  const { planned, same } = kept;
  if (same === Infinity) return [...planned];
  const pages: PlannedPage[] = [];
  for (const { depth, placements } of planned) {
    const staying = placements.filter(({ block }) => block < same);
    // The page on which the first change stands began with it, and does so still.
    if (staying.length === 0 && placements.every(({ from }) => from === 0) && pages.length > 0) {
      if (staying.length < placements.length && placements[0]!.block === same)
        pages.push({ depth, used: 0, placements: [] });
      break;
    }
    if (staying.length === 0) break;
    const last = staying[staying.length - 1]!;
    pages.push({ depth, used: last.at + last.to - last.from, placements: staying });
    if (staying.length < placements.length) break;
  }
  const depthOf = (page: number): number => planned[page]?.depth ?? lines;
  const turn = (): PlannedPage => {
    const page = { depth: depthOf(pages.length), used: 0, placements: [] };
    pages.push(page);
    return page;
  };
  let page = pages[pages.length - 1] ?? turn();
  // Space before the first change is not among the placements.
  const next = pages.flatMap((p) => p.placements).at(-1)?.block ?? -1;
  for (let b = next + 1; b < blocks.length; b++) {
    const block = blocks[b]!;
    const total = block.options[0]!.lines;
    if (block.kind === 'space') {
      if (page.used > 0) page.used = Math.min(page.depth, page.used + total);
      continue;
    }
    const whole =
      total <= lines && (block.whole || Math.min(block.minHead, block.minTail) >= total);
    let from = 0;
    while (from < total) {
      const room = page.depth - page.used;
      const rest = total - from;
      if (page.used > 0 && (room <= 0 || (whole && rest > room))) {
        const before = page;
        page = turn();
        if (from === 0) carryOver(blocks, before, page);
        continue;
      }
      const to = from + (whole ? rest : Math.min(rest, room));
      page.placements.push({ block: b, option: 0, from, to, at: page.used });
      page.used = Math.min(page.depth, page.used + to - from);
      from = to;
    }
  }
  return pages;
}

/** Takes a heading, or whatever else belongs with the next block, along to the next page. */
function carryOver(blocks: readonly FlowBlock[], from: PlannedPage, to: PlannedPage): void {
  let first = from.placements.length;
  while (first > 0) {
    const last = from.placements[first - 1]!;
    const { whole, keepWithNext } = blocks[last.block]!;
    if (!keepWithNext || last.from > 0) break;
    if (!whole && last.to - last.from > 3) {
      // The end of a longer text is enough.
      const cut = last.to - 2;
      const end = { ...last, from: cut, at: last.at + cut - last.from };
      from.placements.splice(first - 1, 1, { ...last, to: cut }, end);
      break;
    }
    first--;
  }
  if (first === 0 || first === from.placements.length) return;
  const moved = from.placements.splice(first);
  const top = moved[0]!.at;
  for (const placement of moved) to.placements.push({ ...placement, at: placement.at - top });
  to.used = from.used - top;
  from.used = top;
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
    const inOrder: Cut[] = [];
    for (let cut = cuts; cut; cut = cut.before) inOrder.unshift(cut);
    for (const cut of inOrder) {
      put(cut.after);
      page = { depth: cut.depth, used: 0, placements: [] };
      pages.push(page);
    }
    put(total);
  });
  return pages;
}
