/**
 * Where a caret can stand on laid-out pages, as plain data, and the questions an editor asks of it. A
 * layout made for editing comes with one `PageCarets` for each page. Lengths are page points.
 */

/**
 * A place in the text of a block. `block` is the id of a block or of a list item; that of an item, a
 * quote or a callout stands for the first paragraph inside unless the paragraph has its own. `offset`
 * counts UTF-16 units of the concatenated `Inline.text`, and one for every `Inline.break`.
 */
export interface TextPosition {
  block: string;
  offset: number;
  /**
   * Where a line was divided inside a word, one offset is both the end of a line and the start of the
   * next. `before` means the end; the start is meant when it is left out.
   */
  affinity?: 'before' | 'after';
}

/** A line of text of one block. Offsets ascend, and are those between characters as readers count them. */
export interface CaretLine {
  block: string;
  top: number;
  height: number;
  baseline: number;
  offsets: number[];
  /** Where a caret stands before the character at each offset; the last is that after all of them. */
  xs: number[];
  /**
   * Only on lines with text that runs from right to left: the far side of each character, which is not
   * always where the next begins. One shorter than `xs`.
   */
  ends?: number[];
  /** Of a line in a table: its row, and the edges of its column. */
  cell?: { row: string; left: number; right: number };
}

/** A thing to click, or to step over: the box of a to-do, or a block without text of its own to edit. */
export interface BlockBox {
  block: string;
  kind: 'todo' | 'solid';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageCarets {
  /** Left edge of the text on this page, which differs between left and right pages. */
  left: number;
  lines: CaretLine[];
  boxes: BlockBox[];
}

export interface CaretPlace {
  page: number;
  x: number;
  top: number;
  height: number;
}

export interface TextRect {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CaretMove = 'up' | 'down' | 'lineStart' | 'lineEnd';

interface Found {
  page: number;
  /** Index of the line on its page. */
  line: number;
  /** Index of the stop on its line. */
  stop: number;
}

/** The text position nearest to a point of a page; null on a page without any. */
export function positionAt(
  pages: readonly PageCarets[],
  page: number,
  x: number,
  y: number,
): TextPosition | null {
  const lines = pages[page]?.lines ?? [];
  /** From the top to the foot of each row, as a short cell takes up all of it. */
  const depths = new Map<string, { top: number; foot: number }>();
  for (const { cell, top, height } of lines) {
    if (!cell) continue;
    const depth = depths.get(cell.row) ?? { top, foot: top };
    depths.set(cell.row, {
      top: Math.min(depth.top, top),
      foot: Math.max(depth.foot, top + height),
    });
  }
  let nearest = -1;
  let least = Infinity;
  for (const [i, line] of lines.entries()) {
    const { top, height, cell } = line;
    const deep = cell ? depths.get(cell.row)! : { top, foot: top + height };
    const outside = Math.max(deep.top - y, y - deep.foot, 0) + aside(line, x);
    const away = outside + Math.abs(top + height / 2 - y) / 1e3;
    if (away < least) [nearest, least] = [i, away];
  }
  if (nearest < 0) return null;
  return positionOf(pages, { page, line: nearest, stop: nearestStop(lines[nearest]!, x) });
}

/** Where the caret stands; null if the layout has no such block. */
export function caretAt(pages: readonly PageCarets[], position: TextPosition): CaretPlace | null {
  const found = find(pages, position);
  if (!found) return null;
  const { top, height, xs } = pages[found.page]!.lines[found.line]!;
  return { page: found.page, x: xs[found.stop]!, top, height };
}

/**
 * Moves by lines, over the edges of pages. Pass the `goalX` that came back when moving up or down again,
 * so that a short line on the way does not pull the caret aside. Null if there is nowhere to go.
 */
export function moveCaret(
  pages: readonly PageCarets[],
  position: TextPosition,
  move: CaretMove,
  goalX?: number,
): { position: TextPosition; goalX: number } | null {
  const from = find(pages, position);
  if (!from) return null;
  const { page, line } = from;
  const here = pages[page]!.lines[line]!;
  if (move === 'lineStart' || move === 'lineEnd') {
    const stop = move === 'lineStart' ? 0 : here.offsets.length - 1;
    return { position: positionOf(pages, { page, line, stop }), goalX: here.xs[stop]! };
  }
  const goal = goalX ?? here.xs[from.stop]!;
  const next = beyond(pages, from, move === 'up' ? -1 : 1, goal);
  if (!next) return null;
  const across = goal + pages[next.page]!.left - pages[page]!.left;
  const stop = nearestStop(pages[next.page]!.lines[next.line]!, across);
  return { position: positionOf(pages, { ...next, stop }), goalX: across };
}

/** What to tint for a selection, whichever of its ends comes first. */
export function rangeRects(
  pages: readonly PageCarets[],
  a: TextPosition,
  b: TextPosition,
): TextRect[] {
  let from = find(pages, a);
  let to = find(pages, b);
  if (!from || !to) return [];
  const order = from.page - to.page || from.line - to.line || from.stop - to.stop;
  if (order === 0) return [];
  if (order > 0) [from, to] = [to, from];
  const rects: TextRect[] = [];
  for (let page = from.page; page <= to.page; page++) {
    const { lines } = pages[page]!;
    const first = page === from.page ? from.line : 0;
    const last = page === to.page ? to.line : lines.length - 1;
    for (let n = first; n <= last; n++) {
      const line = lines[n]!;
      // Beside the parts of a cell on two pages stand those of its neighbours.
      if (line.cell && a.block === b.block && line.block !== a.block) continue;
      const isFirst = page === from.page && n === first;
      const isLast = page === to.page && n === last;
      const start = isFirst ? from.stop : 0;
      const end = isLast ? to.stop : line.offsets.length - 1;
      const { top: y, height } = line;
      const spans: [number, number][] = [];
      for (let s = start; s < end; s++) {
        const near = line.xs[s]!;
        const far = line.ends?.[s] ?? line.xs[s + 1]!;
        const span: [number, number] = [Math.min(near, far), Math.max(near, far)];
        const before = spans[spans.length - 1];
        if (before && Math.abs(before[1] - span[0]) < 0.01) before[1] = span[1];
        else if (before && Math.abs(before[0] - span[1]) < 0.01) before[0] = span[0];
        else spans.push(span);
      }
      // The end of a paragraph shows as selected too, or an empty one would show nothing.
      const next = isLast ? null : neighbour(pages, { page, line: n }, 1);
      if (next && pages[next.page]!.lines[next.line]!.block !== line.block) {
        const x = line.xs[line.xs.length - 1]!;
        const open = spans[spans.length - 1];
        if (open && Math.abs(open[1] - x) < 0.01) open[1] += 0.25 * height;
        else spans.push([x, x + 0.25 * height]);
      }
      for (const [x, right] of spans) rects.push({ page, x, y, width: right - x, height });
    }
  }
  return rects;
}

function find(pages: readonly PageCarets[], position: TextPosition): Found | null {
  const { block, offset, affinity } = position;
  let found: Found | null = null;
  for (const [page, { lines }] of pages.entries()) {
    for (const [line, { block: here, offsets, cell }] of lines.entries()) {
      if (here !== block) {
        // A row on two pages has all its cells on the first before any goes on.
        if (found && !(cell && cell.row === pages[found.page]!.lines[found.line]!.cell?.row))
          return found;
        continue;
      }
      // Spaces swallowed between two lines belong to the end of the first.
      if (found && offsets[0]! > offset) return found;
      if (found && offsets[0] === offset && affinity === 'before') {
        const before: CaretLine = pages[found.page]!.lines[found.line]!;
        if (before.offsets[found.stop] === offset) return found;
      }
      let stop = offsets.length - 1;
      while (stop > 0 && offsets[stop]! > offset) stop--;
      found = { page, line, stop };
    }
  }
  return found;
}

function neighbour(
  pages: readonly PageCarets[],
  { page, line }: Pick<Found, 'page' | 'line'>,
  by: 1 | -1,
): Omit<Found, 'stop'> | null {
  let at = line + by;
  for (let p = page; pages[p]; p += by) {
    const { lines } = pages[p]!;
    if (p !== page) at = by > 0 ? 0 : lines.length - 1;
    if (lines[at]) return { page: p, line: at };
  }
  return null;
}

/** How far a place is from the column that a line is in. */
const aside = ({ cell }: CaretLine, x: number): number =>
  cell ? Math.max(cell.left - x, x - cell.right, 0) : 0;

/** The line above or below. In a table that is in the same cell, or in the same column of the next row. */
function beyond(
  pages: readonly PageCarets[],
  from: Found,
  by: 1 | -1,
  goal: number,
): Omit<Found, 'stop'> | null {
  const lineAt = ({ page, line }: Omit<Found, 'stop'>): CaretLine => pages[page]!.lines[line]!;
  const here = lineAt(from);
  let next = neighbour(pages, from, by);
  while (next && here.cell && lineAt(next).block !== here.block) {
    if (lineAt(next).cell?.row !== here.cell.row) break;
    next = neighbour(pages, next, by);
  }
  const row = next && lineAt(next).cell?.row;
  if (!next || !row || row === here.cell?.row) return next;
  let best = next;
  let least = Infinity;
  for (let at: typeof next | null = next; at; at = neighbour(pages, at, by)) {
    const line = lineAt(at);
    if (line.cell?.row !== row) break;
    const away = aside(line, goal + pages[at.page]!.left - pages[from.page]!.left);
    if (away < least) [best, least] = [at, away];
  }
  return best;
}

function nearestStop({ xs }: CaretLine, x: number): number {
  let nearest = 0;
  for (let i = 1; i < xs.length; i++) {
    if (Math.abs(xs[i]! - x) < Math.abs(xs[nearest]! - x)) nearest = i;
  }
  return nearest;
}

function positionOf(pages: readonly PageCarets[], { page, line, stop }: Found): TextPosition {
  const { block, offsets } = pages[page]!.lines[line]!;
  const position: TextPosition = { block, offset: offsets[stop]! };
  if (stop === offsets.length - 1) {
    const next = neighbour(pages, { page, line }, 1);
    const after = next && pages[next.page]!.lines[next.line]!;
    if (after?.block === block && after.offsets[0] === position.offset)
      position.affinity = 'before';
  }
  return position;
}
