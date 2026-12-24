import type {
  BookcaseSpec,
  BookDisplay,
  BookPlacement,
  LibraryArrangement,
  ShelfBook,
} from '@turner/core';
import { fillShelf, footprint, STAND_GAP, type Volume } from './fill-shelf.ts';
import { chance } from './hash.ts';
import { caseLabels } from './labels.ts';
import { orderBooks, type GroupKey, type Shelved, type SortKey } from './order.ts';
import { placeBookcases, type RoomLayout } from './room.ts';
import { deriveSize } from './size.ts';

export type { GroupKey, RoomLayout, SortKey };

export interface ArrangeOptions {
  /** Order of the books, from the top shelf down and from left to right. Default `author`. */
  sort?: SortKey;
  /** Keeps books of a kind together, whatever the sort. Default `none`. */
  group?: GroupKey;
  /**
   * What sets one group apart from the next: a new bookcase, a new shelf, or a small gap around the larger
   * groups. By default groups that fill shelves of their own start a new one, and smaller ones get a gap.
   */
  groupBreak?: 'bookcase' | 'shelf' | 'gap';
  /** `mixed` turns a few books on each shelf face out. A book's own `display` always wins. Default `spine`. */
  display?: BookDisplay | 'mixed';
  /** By default up to eight bookcases stand along a wall, and more stand in facing rows. */
  layout?: RoomLayout;
  /** How much of a shelf's width is filled before the next is begun, from 0.3 to 1. Default 0.88. */
  density?: number;
  /** Shelves are made taller and deeper than asked where a book would not fit. */
  spec?: Partial<BookcaseSpec>;
}

export interface ShelfLabel {
  bookcase: number;
  shelf: number;
  /** Left edge of the first book it describes, in the bookcase's frame. */
  x: number;
  text: string;
}

export interface Arrangement extends LibraryArrangement {
  /** In reading order: each bookcase from the top shelf down, each shelf from left to right. */
  books: BookPlacement[];
  /** Where each group begins, once per shelf that it begins or continues on. Empty without groups. */
  shelfLabels: ShelfLabel[];
}

const SHELF_WIDTH = 90;
const SHELF_DEPTH = 24;
const BOARD = 2.2;
const PLINTH = 10;
const MAX_SHELVES = 6;
/** The top shelf stays within reach. */
const MAX_CASE_HEIGHT = 215;
const MIN_SHELF_HEIGHT = 26;
/** Room to tip a book out by its head, and for the corner of a leaning one. */
const HEADROOM = 2.5;
const GROUP_GAP = 2.5;
/** Groups smaller than this run on without a gap. */
const GAP_FROM = 4;
const FACE_OUT_SHARE = 0.12;
const FACE_OUT_PER_SHELF = 2;

/**
 * Finds a place for every book. The result depends only on the books and the options.
 *
 * What is irregular about a book, such as its depth on the shelf or the gap beside it, follows from its own
 * identity. Shelves end at places picked by the books around them rather than by a running total, so that a new
 * book moves those near it and the shelves beyond soon fall back into step.
 */
export function arrange(books: readonly ShelfBook[], options: ArrangeOptions = {}): Arrangement {
  const group = options.group ?? 'none';
  const display = options.display ?? 'spine';
  const sort = options.sort ?? 'author';

  const ordered = orderBooks(books, sort, group);
  const volumes = ordered.map((shelved) => toVolume(shelved, display));
  const spec = fitSpec(options.spec, volumes);
  const groupBreak = options.groupBreak ?? usualBreak(volumes, spec.shelfWidth);
  if (groupBreak === 'gap') spaceGroups(volumes);
  const rows = spec.shelfHeights.length;
  const shelves = divide(volumes, spec.shelfWidth, options.density ?? 0.88, groupBreak, rows);

  const caseCount = shelves.length ? shelves.at(-1)!.bookcase + 1 : 0;
  if (caseCount <= 1 && !options.spec?.shelfHeights) {
    // A small collection gets a bookcase of its own height instead of empty shelves.
    spec.shelfHeights.length = Math.min(rows, Math.max(2, shelves.length));
  }

  const placed: BookPlacement[] = [];
  const shelfLabels: ShelfLabel[] = [];
  const top = spec.shelfHeights.length - 1;
  const floors = shelfFloors(spec);
  for (const { bookcase, row, contents } of shelves) {
    const shelf = top - row;
    const placements = fillShelf(contents, {
      key: `${bookcase}/${row}`,
      width: spec.shelfWidth,
      height: spec.shelfHeights[shelf]!,
      depth: spec.shelfDepth,
    });
    let labelled: string | undefined;
    for (const [i, placement] of placements.entries()) {
      const { shelved, size } = contents[i]!;
      if (shelved.group && shelved.group !== labelled) {
        labelled = shelved.group;
        const across = placement.display === 'cover' ? size.width : size.thickness;
        // A book lying flat has its foot at the right.
        const reach = placement.lean < -1 ? size.height : across / 2;
        shelfLabels.push({ bookcase, shelf, x: placement.x - reach, text: labelled });
      }
      placed.push({
        bookId: shelved.book.id,
        bookcase,
        shelf,
        size,
        ...placement,
        y: floors[shelf]! + placement.y,
      });
    }
  }

  const labels = caseLabels(shelves, sort, group);
  const layout = options.layout ?? (caseCount > 8 ? 'facing' : 'wall');
  // An empty library still has a bookcase to fill.
  const bookcases = placeBookcases(Math.max(1, caseCount), spec, layout).map((place, index) => {
    const label = labels[index];
    return { index, ...place, ...(label ? { label } : {}) };
  });
  return { spec, bookcases, books: placed, shelfLabels };
}

function toVolume(shelved: Shelved, display: BookDisplay | 'mixed'): Volume {
  const { book } = shelved;
  const size = deriveSize(book);
  const mixed = display === 'mixed';
  const slot = chance(`${book.id}#gap`);
  return {
    shelved,
    size,
    display: book.display ?? (mixed ? 'spine' : display),
    mayFaceOut: mixed && !book.display && chance(`${book.id}#face`) < FACE_OUT_SHARE,
    // Most books touch, or nearly; one in twenty was not pushed home.
    gap: slot < 0.05 ? 0.3 + slot * 4 : 0.02 + slot * 0.05,
    space: 0,
  };
}

/** A new shelf for each group is wasteful unless the groups come near to filling one. */
function usualBreak(volumes: readonly Volume[], shelfWidth: number): 'shelf' | 'gap' {
  const groups = new Set(volumes.map((v) => v.shelved.group)).size;
  const total = volumes.reduce((sum, v) => sum + footprint(v), 0);
  return total >= 0.75 * shelfWidth * groups ? 'shelf' : 'gap';
}

function spaceGroups(volumes: Volume[]): void {
  const sizes = new Map<string | undefined, number>();
  for (const { shelved } of volumes) sizes.set(shelved.group, (sizes.get(shelved.group) ?? 0) + 1);
  for (let i = 1; i < volumes.length; i++) {
    const [before, here] = [volumes[i - 1]!.shelved.group, volumes[i]!.shelved.group];
    if (before === here) continue;
    if (Math.max(sizes.get(before)!, sizes.get(here)!) >= GAP_FROM) volumes[i]!.space = GROUP_GAP;
  }
}

/** The bookcase asked for, or a common one, with shelves that hold the largest book. */
function fitSpec(asked: Partial<BookcaseSpec> = {}, volumes: readonly Volume[]): BookcaseSpec {
  let tallest = 0;
  let widest = 0;
  for (const { size } of volumes) {
    tallest = Math.max(tallest, size.height);
    widest = Math.max(widest, size.width);
  }
  const need = tallest + HEADROOM;
  // In steps, so that a slightly taller book seldom changes the furniture.
  const usual = Math.max(MIN_SHELF_HEIGHT, 2 * Math.ceil(need / 2));
  const board = asked.board ?? BOARD;
  const plinth = asked.plinth ?? PLINTH;
  const reach = Math.floor((MAX_CASE_HEIGHT - plinth) / (usual + board));
  const count = Math.min(MAX_SHELVES, Math.max(1, reach));
  const heights = asked.shelfHeights?.length ? asked.shelfHeights : Array(count).fill(usual);
  return {
    shelfWidth: Math.max(asked.shelfWidth ?? SHELF_WIDTH, widest + 2 * STAND_GAP),
    shelfHeights: heights.map((height: number) => Math.max(height, need)),
    shelfDepth: Math.max(asked.shelfDepth ?? SHELF_DEPTH, Math.ceil(widest + 2)),
    board,
    plinth,
  };
}

/** Height above the floor of each shelf's top surface. */
export function shelfFloors(spec: BookcaseSpec): number[] {
  let y = spec.plinth;
  return spec.shelfHeights.map((height) => {
    const floor = y;
    y += height + spec.board;
    return floor;
  });
}

export interface FilledShelf {
  bookcase: number;
  /** 0 is the top shelf. */
  row: number;
  contents: Volume[];
}

function divide(
  volumes: readonly Volume[],
  shelfWidth: number,
  density: number,
  groupBreak: 'bookcase' | 'shelf' | 'gap',
  rows: number,
): FilledShelf[] {
  const fill = Math.min(1, Math.max(0.3, density));
  const most = shelfWidth * Math.min(0.985, fill + 0.05);
  const least = Math.min(shelfWidth * (fill - 0.08), most * 0.9);
  const shelves: FilledShelf[] = [];
  let bookcase = 0;
  let row = 0;
  let start = 0;

  while (start < volumes.length) {
    const group = volumes[start]!.shelved.group;
    const contents: Volume[] = [];
    let used = 0;
    let facing = 0;
    let end = start;
    let best = Infinity;
    let full = false;
    for (let i = start; i < volumes.length; i++) {
      const volume = volumes[i]!;
      if (groupBreak !== 'gap' && volume.shelved.group !== group) break;
      // The book that opens the next shelf is, among those in reach, the one with the lowest number.
      // Covers are so wide that the last two places on a shelf are all the choice there is.
      const lastCovers = volume.display === 'cover' && used + 2 * footprint(volume) > most;
      if (i > start && (used >= least || lastCovers)) {
        const lot = chance(`${volume.shelved.book.id}#break`);
        if (lot < best) {
          best = lot;
          end = i;
        }
      }
      const faceOut = volume.mayFaceOut && facing < FACE_OUT_PER_SHELF && i > start;
      const shown: Volume = {
        ...volume,
        display: faceOut ? 'cover' : volume.display,
        space: i > start ? volume.space : 0,
      };
      used += shown.space + footprint(shown) + shown.gap;
      if (used > most && i > start) {
        full = true;
        break;
      }
      if (faceOut) facing++;
      contents.push(shown);
    }
    if (!full || end === start) end = start + contents.length;
    contents.length = end - start;
    shelves.push({ bookcase, row, contents });

    const newGroup = end < volumes.length && volumes[end]!.shelved.group !== group;
    row++;
    if (row === rows || (groupBreak === 'bookcase' && newGroup)) {
      row = 0;
      bookcase++;
    }
    start = end;
  }
  return shelves;
}
