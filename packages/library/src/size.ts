import type { BookDimensions, BookSize, ShelfBook } from '@turner/core';
import { between, chance, weighted } from './hash.ts';
import { authorIdentity, bookIdentity } from './names.ts';

/**
 * What the case adds to the page block, in centimetres. The boards match the reader's; the rest is measured from
 * the closed `BookObject`, so that a book keeps its size when it is taken from the shelf.
 */
export const BINDING = {
  boardThickness: 0.28,
  boardSquare: 0.32,
  /** Joint and rounded spine behind the page's inner edge, plus the jacket's fold. */
  spine: 0.57,
  /** Endpapers and jacket on both sides. */
  slack: 0.1,
} as const;

/**
 * A few leaves stitched into a paper cover, with nothing to overhang them. A `BookObject` cannot be as thin: whoever
 * puts one in place of a pamphlet on the shelf scales it to `deriveSize`.
 */
const PAMPHLET: Record<keyof typeof BINDING, number> = {
  boardThickness: 0.06,
  boardSquare: 0,
  spine: 0.4,
  slack: 0.1,
};
/** The thinnest boards whose rounded edges stay inside the jacket of a `BookObject`. */
const THINNEST_BOARD = 0.12;
/** Up to so many pages are not worth a case. Covers are designed for the same limits: see `@turner/cover`. */
const PAMPHLET_PAGES = 24;
const PAMPHLET_THICKNESS = 0.7;
const FEWEST_PAGES = 12;

/** Antique wove, as in novels of the 1920s. */
const LEAF = 0.0125;
/** Longer books are printed on thinner stock, down to bible paper. */
const BULKY_PAGES = 480;
const THINNEST_LEAF = 0.0045;

/** Square centimetres in a page of 14 × 21 cm. */
const USUAL_PAGE = 293;
/** On such a page, margins included: 280 words in all. */
const WORDS_PER_CM2 = 0.956;

const SMALLEST = 1;
const THINNEST = 0.3;
const LARGEST = 60;

type Kind = 'fiction' | 'poetry' | 'children' | 'art' | 'reference' | 'other';

interface Format {
  /** Outside the boards. */
  width: number;
  height: number;
  /** How common the format is before, between and after 1900 and 1945. */
  era: [number, number, number];
  kinds: Partial<Record<Kind, number>>;
  /** Lengths, in words, that it is used for. */
  words: [number, number];
}

/** British and American trade sizes. The dimensions are those of the bound book. */
const FORMATS: Record<string, Format> = {
  foolscapOctavo: {
    width: 11.4,
    height: 17.5,
    era: [3, 2, 0.5],
    kinds: { poetry: 4, art: 0, reference: 0.3 },
    words: [0, 130_000],
  },
  massMarket: {
    width: 11.2,
    height: 18,
    era: [0, 0.5, 3],
    kinds: { art: 0, reference: 0.2, children: 0.5 },
    words: [20_000, 220_000],
  },
  crownOctavo: {
    width: 13,
    height: 19.4,
    era: [5, 5, 1.5],
    kinds: { fiction: 1.4, art: 0.1, reference: 0.5 },
    words: [10_000, 260_000],
  },
  trade: {
    width: 14.2,
    height: 21.1,
    era: [1, 4, 5],
    kinds: { fiction: 1.3, art: 0.2 },
    words: [30_000, 450_000],
  },
  demyOctavo: {
    width: 14.8,
    height: 22.4,
    era: [4, 4, 3],
    kinds: { other: 1.4, art: 0.3, children: 0.4 },
    words: [45_000, 900_000],
  },
  royalOctavo: {
    width: 16.3,
    height: 24.2,
    era: [2, 1.5, 3],
    kinds: { fiction: 0.5, reference: 3, other: 1.3, poetry: 0.3 },
    words: [90_000, Infinity],
  },
  squareOctavo: {
    width: 17.6,
    height: 21.6,
    era: [0.3, 0.4, 0.4],
    kinds: { fiction: 0, children: 14, art: 3, reference: 0.3, other: 0.3 },
    words: [0, 90_000],
  },
  crownQuarto: {
    width: 19.6,
    height: 25.4,
    era: [0.2, 0.2, 0.4],
    kinds: { fiction: 0, poetry: 0, children: 3, art: 18, reference: 4, other: 0.3 },
    words: [0, Infinity],
  },
  demyQuarto: {
    width: 22.8,
    height: 28.8,
    era: [0.1, 0.1, 0.3],
    kinds: { fiction: 0, poetry: 0, children: 0.5, art: 16, reference: 1.5, other: 0 },
    words: [0, Infinity],
  },
};

const KINDS: [Kind, RegExp][] = [
  ['children', /child|juvenile|picture book|fairy|young/i],
  ['poetry', /poe(?:m|t)|verse/i],
  ['art', /\bart\b|\barts\b|photo|design|architect|atlas|cook/i],
  ['reference', /referen|dictionar|encyclop|textbook|law\b|medic|engineer/i],
  [
    'fiction',
    /fiction|novel|stor(?:y|ies)|myster|fantasy|romance|horror|adventure|gothic|thriller/i,
  ],
];

function kindOf(book: ShelfBook): Kind {
  const category = book.category ?? '';
  if (/non-?fiction/i.test(category)) return 'other';
  return KINDS.find(([, pattern]) => pattern.test(category))?.[0] ?? 'other';
}

/** Typical lengths in words, for a book whose length is not known. */
const TYPICAL_WORDS: Record<Kind, [number, number]> = {
  fiction: [55_000, 150_000],
  poetry: [18_000, 50_000],
  children: [12_000, 60_000],
  art: [40_000, 110_000],
  reference: [120_000, 300_000],
  other: [60_000, 150_000],
};

const positive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

const known = (value: number | undefined, smallest = SMALLEST): number | undefined =>
  positive(value) ? Math.min(LARGEST, Math.max(smallest, value)) : undefined;

/** Whether a book is a stitched pamphlet rather than bound in boards. */
export function isPamphlet(book: ShelfBook): boolean {
  if (positive(book.size?.thickness) && book.size.thickness < PAMPHLET_THICKNESS) return true;
  const pages = positive(book.pageCount)
    ? book.pageCount
    : positive(book.wordCount)
      ? book.wordCount / 280
      : undefined;
  return pages !== undefined && pages <= PAMPHLET_PAGES;
}

const caseOf = (book: ShelfBook) => (isPamphlet(book) ? PAMPHLET : BINDING);

function wordsIn(book: ShelfBook): number {
  if (positive(book.wordCount)) return book.wordCount;
  if (positive(book.pageCount)) return book.pageCount * 280;
  return between(`${bookIdentity(book)}#length`, ...TYPICAL_WORDS[kindOf(book)]);
}

const round = (cm: number): number => Math.round(cm * 100) / 100;

function trimOf(book: ShelfBook): { width: number; height: number } {
  const author = authorIdentity(book.author);
  // Many authors stand on the shelf as a set: one publisher, one format.
  const isSet = author !== '' && author !== 'anonymous' && chance(`${author}#set`) < 0.45;
  const key = isSet ? `${author}|${(book.category ?? '').toLowerCase()}` : bookIdentity(book);

  const words = wordsIn(book);
  const kind = kindOf(book);
  const era = book.year === undefined || book.year >= 1945 ? 2 : book.year >= 1900 ? 1 : 0;
  // A set is made at one time, whatever the dates of the works in it.
  const weigh = (format: Format): number => {
    const suited = words >= format.words[0] && words <= format.words[1];
    return suited ? format.era[isSet ? 1 : era] * (format.kinds[kind] ?? 1) : 0;
  };
  const format = weighted(Object.values(FORMATS), weigh, chance(`${key}#format`));
  return {
    width: round(format.width * between(`${key}#width`, 0.985, 1.015)),
    height: round(format.height * between(`${key}#height`, 0.98, 1.02)),
  };
}

/** Printed pages: the known number, or as many as the words need on pages of this trim. */
export function estimatePageCount(
  book: ShelfBook,
  trim: Pick<BookSize, 'width' | 'height'> = deriveSize(book),
): number {
  if (positive(book.pageCount)) return Math.max(1, Math.round(book.pageCount));
  const words = wordsIn(book);
  const { pageWidth, pageHeight } = pageOf(trim, caseOf(book));
  const area = pageWidth * pageHeight;
  // Small pages have smaller type and margins, and long works are set closer: half as many words again at 370,000.
  const density =
    WORDS_PER_CM2 *
    Math.min(1.3, (USUAL_PAGE / area) ** 0.35) *
    (1 + 0.5 * Math.min(2, Math.max(0, (words - 90_000) / 280_000)));
  return Math.max(isPamphlet(book) ? FEWEST_PAGES : 16, Math.ceil(words / (area * density)));
}

/** Leaves without boards, in centimetres. */
export function pageBlockThickness(pageCount: number): number {
  const leaf = LEAF * Math.min(1, (BULKY_PAGES / pageCount) ** 0.55);
  return Math.ceil(pageCount / 2) * Math.max(THINNEST_LEAF, leaf);
}

const caseThickness = ({ boardThickness, slack }: typeof PAMPHLET): number =>
  2 * boardThickness + slack;

/** Boards included. Depends only on the book, and only on what it is, not on its id or its neighbours. */
export function deriveSize(book: ShelfBook): BookSize {
  const width = known(book.size?.width);
  const height = known(book.size?.height);
  const derived = trimOf(book);
  // One known side keeps the proportions of the format.
  const trim = {
    width: width ?? (height ? round((height * derived.width) / derived.height) : derived.width),
    height: height ?? (width ? round((width * derived.height) / derived.width) : derived.height),
  };
  const thickness =
    known(book.size?.thickness, THINNEST) ??
    round(
      Math.min(
        LARGEST,
        Math.max(
          THINNEST,
          caseThickness(caseOf(book)) + pageBlockThickness(estimatePageCount(book, trim)),
        ),
      ),
    );
  return { ...trim, thickness };
}

const pageOf = (
  size: Pick<BookSize, 'width' | 'height'>,
  { boardSquare, spine }: typeof PAMPHLET,
) => ({
  pageWidth: Math.max(0.5, size.width - boardSquare - spine),
  pageHeight: Math.max(0.5, size.height - 2 * boardSquare),
});

/**
 * The binding of the book on the shelf, for the 3D book that takes its place. `leafCount` is that of the finished
 * layout, where there is one; the paper's thickness then makes up the difference.
 */
export function bindingOf(
  book: ShelfBook,
  leafCount = Math.ceil(estimatePageCount(book) / 2),
): BookDimensions {
  const size = deriveSize(book);
  const binding = caseOf(book);
  return {
    ...pageOf(size, binding),
    leafCount,
    leafThickness: Math.max(0.05, size.thickness - caseThickness(binding)) / leafCount,
    boardThickness: Math.max(THINNEST_BOARD, binding.boardThickness),
    boardSquare: binding.boardSquare,
  };
}
