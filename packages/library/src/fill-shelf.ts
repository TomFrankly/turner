import type { BookDisplay, BookPlacement, BookSize } from '@turner/core';
import { between, chance } from './hash.ts';
import type { Shelved } from './order.ts';

/** A book on its way to the shelf. */
export interface Volume {
  shelved: Shelved;
  size: BookSize;
  display: BookDisplay;
  /** Will stand face out if the shelf has room for another such book. */
  mayFaceOut: boolean;
  /** Clearance to its right. */
  gap: number;
  /** Extra clearance to its left, where a group begins. */
  space: number;
}

export interface ShelfRoom {
  /** Names the shelf. What is irregular about the shelf as a whole follows from this. */
  key: string;
  width: number;
  height: number;
  depth: number;
}

/** A place on a shelf; y is measured from the shelf's surface. */
export type Spot = Pick<BookPlacement, 'display' | 'x' | 'y' | 'z' | 'lean' | 'recline'>;

/** Clearance on each side of a book on a stand. */
export const STAND_GAP = 1.4;
/** The width of shelf a book takes up, without the clearance to its neighbours. */
export const footprint = ({ display, size }: Pick<Volume, 'display' | 'size'>): number =>
  display === 'cover' ? size.width + 2 * STAND_GAP : size.thickness;

const WIDEST_STAND_GAP = 7;
const RECLINE = 0.21;
/** Keeps surfaces that rest on each other from coinciding. */
const TOUCH = 0.01;
const DEGREE = Math.PI / 180;
/** Books thicker than this stand up by themselves. */
const STANDS_ALONE = 4.5;

/** Places the books of one shelf, given from left to right. They must fit side by side. */
export function fillShelf(volumes: readonly Volume[], room: ShelfRoom): Spot[] {
  if (volumes.every((v) => v.display === 'cover')) return spreadOut(volumes, room);

  const left = -room.width / 2;
  const spots: Spot[] = [];
  let x = left + between(`${room.key}#start`, 0.05, 0.4);
  for (const v of volumes) {
    x += v.space;
    const across = footprint(v);
    spots.push(v.display === 'cover' ? onStand(v, x + across / 2, room) : upright(v, x, room));
    x += across + v.gap;
  }
  settle(volumes, spots, room, x);
  return spots;
}

/** Face-out books share the whole shelf evenly, unless that would leave them lost on it. */
function spreadOut(volumes: readonly Volume[], room: ShelfRoom): Spot[] {
  const total = volumes.reduce((sum, v) => sum + v.size.width, 0);
  const gap = Math.min(WIDEST_STAND_GAP, (room.width - total) / (volumes.length + 1));
  let x = -(total + gap * (volumes.length - 1)) / 2;
  return volumes.map((v) => {
    const spot = onStand(v, x + v.size.width / 2, room);
    x += v.size.width + gap;
    return spot;
  });
}

function upright(v: Volume, left: number, room: ShelfRoom): Spot {
  return { ...standing, x: left + v.size.thickness / 2, y: 0, z: depthOf(v, room) };
}

const standing = { display: 'spine', lean: 0, recline: 0 } as const;

/** Spines line up near the front of the shelf, but only as well as hands line them up. */
function depthOf(v: Volume, room: ShelfRoom): number {
  const inset = 1.3 + between(`${v.shelved.book.id}#depth`, -0.45, 0.45);
  return Math.max(v.size.width / 2 + 0.3, room.depth - inset - v.size.width / 2);
}

function onStand(v: Volume, x: number, room: ShelfRoom): Spot {
  const { height, thickness } = v.size;
  const sin = Math.sin(RECLINE);
  const reach = (thickness / 2) * Math.cos(RECLINE);
  return {
    display: 'cover',
    x,
    // The back edge of the foot rests on the shelf.
    y: (thickness / 2) * sin,
    z: Math.max(height * sin + reach + 0.3, room.depth - 2.5 - reach),
    lean: 0,
    recline: RECLINE,
  };
}

/** Deals with the free width to the right of `end`: books slump into it, or lie in it, or it opens mid-shelf. */
function settle(volumes: readonly Volume[], spots: Spot[], room: ShelfRoom, end: number): void {
  const wall = room.width / 2;
  const mood = chance(`${room.key}#mood`);
  const count = volumes.length;
  if (mood < 0.12 && layStack(volumes, spots, room)) return;

  if (mood < 0.35 && count >= 8 && wall - end > 4) {
    // The last books are pushed up against the right-hand side.
    const split = Math.round(count * between(`${room.key}#split`, 0.55, 0.8));
    const shift = wall - 0.1 - end + volumes[count - 1]!.gap;
    for (let i = split; i < count; i++) spots[i]!.x += shift;
    if (mood < 0.26) slump(volumes, spots, room, split - 1, -1, edge(volumes, spots, split, -1));
    else slump(volumes, spots, room, split, 1, edge(volumes, spots, split - 1, 1));
    return;
  }
  if (mood < 0.85) slump(volumes, spots, room, count - 1, -1, wall);
}

/** The left (-1) or right (1) side of an upright book or a stand. */
function edge(volumes: readonly Volume[], spots: Spot[], i: number, side: -1 | 1): number {
  return spots[i]!.x + (side * footprint(volumes[i]!)) / 2;
}

/**
 * Lets the books at the open end of a row lean on those behind them: `at` is the outermost, `side` the way they
 * lean, -1 to the left. They may not cross `limit`. Nothing happens where they could not come to rest.
 *
 * The work is done as if leaning left, with x negated for the other side. A leaning book touches the shelf with
 * one edge of its foot, at `foot`. Its side then runs up and inward, and rests on its neighbour's face or, if the
 * neighbour is the shorter, on its top edge. Books that lean together share one angle and lie flush.
 */
function slump(
  volumes: readonly Volume[],
  spots: Spot[],
  room: ShelfRoom,
  at: number,
  side: -1 | 1,
  limit: number,
): void {
  const wanted = 1 + Math.floor(3 * chance(`${room.key}#many`));
  let leaning = 0;
  while (
    leaning < wanted &&
    volumes[at + side * leaning]?.display === 'spine' &&
    volumes[at + side * leaning]!.size.thickness < STANDS_ALONE
  )
    leaning++;
  if (!leaning) return;

  const first = at + side * (leaning - 1);
  const support = volumes[first + side];
  if (support && support.display !== 'spine') return;
  const face = support
    ? edge(volumes, spots, first + side, side === -1 ? 1 : -1) * -side + TOUCH
    : -room.width / 2 + TOUCH;
  const supportHeight = support?.size.height ?? room.height;
  const supportDepth = support?.size.thickness ?? 0;

  const angle = between(`${room.key}#angle`, 5, 13) * DEGREE;
  const [sin, cos, tan] = [Math.sin(angle), Math.cos(angle), Math.tan(angle)];
  const feet: number[] = [];
  let foot = 0;
  for (let i = 0; i < leaning; i++) {
    const { height, thickness } = volumes[first - side * i]!.size;
    const top = height * cos;
    const contact = Math.min(top, supportHeight);
    if (i === 0) foot = face + contact * tan;
    // A book that would tip over its neighbour, or push into it from further out, stays upright.
    if (contact < 0.6 * height) return;
    if (foot - contact * tan < face - TOUCH / 2) return;
    if (foot - top * tan < face - supportDepth) return;
    if (top + thickness * sin > room.height) return;
    feet.push(foot);
    foot += thickness / cos + TOUCH;
    if (feet[i]! + thickness * cos > limit * -side - 0.1) return;
  }
  for (const [i, x] of feet.entries()) {
    const index = first - side * i;
    const half = volumes[index]!.size.thickness / 2;
    Object.assign(spots[index]!, {
      x: (x + half * cos) * -side,
      y: half * sin,
      lean: angle * side,
    });
  }
}

/**
 * Lays the last few books flat, largest at the bottom, spines out and front covers up, which is the way round
 * that keeps the titles upright: a lean of a quarter turn to the left.
 */
function layStack(volumes: readonly Volume[], spots: Spot[], room: ShelfRoom): boolean {
  const count = 3 + Math.floor(2 * chance(`${room.key}#many`));
  const first = volumes.length - count;
  if (first < 6) return false;
  const lying = volumes.slice(first);
  if (lying.some((v) => v.display === 'cover' || v.space > 0)) return false;

  const start = edge(volumes, spots, first - 1, 1) + between(`${room.key}#stack`, 0.4, 1.2);
  const longest = Math.max(...lying.map((v) => v.size.height));
  const pile = lying.reduce((sum, v) => sum + v.size.thickness + TOUCH, 0);
  if (start + longest + 0.2 > room.width / 2 || pile > 0.75 * room.height) return false;

  const order = lying
    .map((v, i) => ({ v, index: first + i }))
    .sort((a, b) => b.v.size.height * b.v.size.width - a.v.size.height * a.v.size.width);
  let y = 0;
  for (const { v, index } of order) {
    const { height, thickness } = v.size;
    const slack = (longest - height) * chance(`${v.shelved.book.id}#lie`);
    Object.assign(spots[index]!, {
      x: start + slack + height,
      y: y + thickness / 2,
      lean: -Math.PI / 2,
    });
    y += thickness + TOUCH;
  }
  return true;
}
