import { describe, expect, it } from 'vitest';
import type { ShelfBook } from '@turner/core';
import {
  arrange,
  deriveSize,
  shelfFloors,
  syntheticLibrary,
  type Arrangement,
  type ArrangeOptions,
} from '../src/index.ts';

type Point = [x: number, y: number];

const EPSILON = 1e-6;

/** Outline of a placed book seen from the front, in its bookcase's frame. */
function outline(book: Arrangement['books'][number]): Point[] {
  const { width, height, thickness } = book.size;
  const across = book.display === 'cover' ? width : thickness;
  // A reclining book is lower than it is tall, and the front edge of its foot is off the shelf.
  const cos = Math.cos(book.recline);
  const foot = -(thickness / 2) * Math.sin(book.recline);
  const top = height * cos - foot;
  return (
    [
      [-across / 2, foot],
      [across / 2, foot],
      [across / 2, top],
      [-across / 2, top],
    ] as Point[]
  ).map(([x, y]) => [
    book.x + x * Math.cos(book.lean) + y * Math.sin(book.lean),
    book.y - x * Math.sin(book.lean) + y * Math.cos(book.lean),
  ]);
}

/** How deep two convex outlines overlap, by separating axes; 0 or less if they don't. */
function overlap(a: Point[], b: Point[]): number {
  let least = Infinity;
  for (const shape of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const [p, q] = [shape[i]!, shape[i + 1]!];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const axis: Point = [(q[1] - p[1]) / length, (p[0] - q[0]) / length];
      const span = (points: Point[]) => {
        const along = points.map(([x, y]) => x * axis[0] + y * axis[1]);
        return [Math.min(...along), Math.max(...along)] as const;
      };
      const [aLow, aHigh] = span(a);
      const [bLow, bHigh] = span(b);
      least = Math.min(least, aHigh - bLow, bHigh - aLow);
    }
  }
  return least;
}

function shelvesOf({ books }: Arrangement) {
  const shelves = new Map<string, Arrangement['books']>();
  for (const book of books) {
    const key = `${book.bookcase}/${book.shelf}`;
    if (!shelves.has(key)) shelves.set(key, []);
    shelves.get(key)!.push(book);
  }
  return [...shelves.values()];
}

/** Every physical rule at once; returns what is broken. */
function faults(arrangement: Arrangement): string[] {
  const { spec } = arrangement;
  const floors = shelfFloors(spec);
  const found: string[] = [];
  for (const shelf of shelvesOf(arrangement)) {
    const outlines = shelf.map(outline);
    for (const [i, book] of shelf.entries()) {
      const floor = floors[book.shelf]!;
      const [xs, ys] = [outlines[i]!.map((p) => p[0]), outlines[i]!.map((p) => p[1])];
      if (Math.min(...xs) < -spec.shelfWidth / 2 - EPSILON) found.push(`${book.bookId}: left side`);
      if (Math.max(...xs) > spec.shelfWidth / 2 + EPSILON) found.push(`${book.bookId}: right side`);
      if (Math.min(...ys) < floor - EPSILON) found.push(`${book.bookId}: sunk`);
      if (Math.max(...ys) > floor + spec.shelfHeights[book.shelf]!)
        found.push(`${book.bookId}: top`);
      if (Math.abs(book.lean) < 1 && Math.min(...ys) > floor + EPSILON)
        found.push(`${book.bookId}: floats`);

      const { width, height, thickness } = book.size;
      const half = book.display === 'cover' ? (thickness / 2) * Math.cos(book.recline) : width / 2;
      const back = book.z - half - height * Math.sin(book.recline);
      if (back < 0 || book.z + half > spec.shelfDepth) found.push(`${book.bookId}: depth`);
      for (let j = i + 1; j < shelf.length; j++)
        if (overlap(outlines[i]!, outlines[j]!) > EPSILON)
          found.push(`${book.bookId} overlaps ${shelf[j]!.bookId}`);
    }
  }
  return found;
}

const leaning = ({ books }: Arrangement) =>
  books.filter((b) => b.lean !== 0 && Math.abs(b.lean) < 1);

describe('arrange', () => {
  const library = syntheticLibrary(1500);

  const cases: [string, ArrangeOptions][] = [
    ['spines', {}],
    ['covers', { display: 'cover' }],
    ['some covers', { display: 'mixed' }],
    ['full shelves', { density: 1, display: 'mixed' }],
    ['sparse shelves', { density: 0.4 }],
    ['categories', { group: 'category', display: 'mixed' }],
    ['a bookcase per category', { group: 'category', groupBreak: 'bookcase' }],
    ['authors', { group: 'author', sort: 'year' }],
    ['narrow shelves', { spec: { shelfWidth: 32 }, display: 'mixed' }],
    [
      'shelves too small for the books',
      { spec: { shelfWidth: 5, shelfHeights: [10, 10], shelfDepth: 5 } },
    ],
  ];
  it.each(cases)('keeps every book on its shelf and clear of the others: %s', (_, options) => {
    const arrangement = arrange(library, options);
    expect(faults(arrangement)).toEqual([]);
    expect(new Set(arrangement.books.map((b) => b.bookId)).size).toBe(library.length);
  });

  it('has books that lean, both ways, and rest on something', () => {
    const arrangement = arrange(library);
    const tilted = leaning(arrangement);
    expect(tilted.some((b) => b.lean < 0)).toBe(true);
    expect(tilted.some((b) => b.lean > 0)).toBe(true);
    const half = arrangement.spec.shelfWidth / 2;
    for (const shelf of shelvesOf(arrangement)) {
      for (const [i, book] of shelf.entries()) {
        if (book.lean === 0 || Math.abs(book.lean) > 1) continue;
        // Nudged a millimetre the way it leans, it runs into its neighbour or the side of the bookcase.
        const side = Math.sign(book.lean);
        const nudged = outline({ ...book, x: book.x + 0.1 * side });
        const neighbour = shelf[i + side];
        const touches = neighbour
          ? overlap(nudged, outline(neighbour)) > 0
          : Math.max(...nudged.map(([x]) => x * side)) > half;
        expect(touches, book.bookId).toBe(true);
      }
    }
  });

  it('lays some books flat, each resting on the one below', () => {
    const { books, spec } = arrange(library);
    const floors = shelfFloors(spec);
    const lying = books.filter((b) => b.lean < -1);
    expect(lying.length).toBeGreaterThan(2);
    for (const book of lying) {
      const bottom = book.y - book.size.thickness / 2;
      const below = lying.some(
        (b) =>
          b.bookcase === book.bookcase &&
          b.shelf === book.shelf &&
          Math.abs(b.y + b.size.thickness / 2 - bottom) < 0.02 &&
          b.size.height * b.size.width >= book.size.height * book.size.width,
      );
      expect(below || Math.abs(bottom - floors[book.shelf]!) < EPSILON).toBe(true);
    }
  });

  it('fits shelves to an outsized book', () => {
    const atlas: ShelfBook = { ...library[0]!, id: 'atlas', size: { width: 38, height: 52 } };
    const arrangement = arrange([...library.slice(0, 200), atlas]);
    expect(faults(arrangement)).toEqual([]);
    expect(Math.min(...arrangement.spec.shelfHeights)).toBeGreaterThan(52);
  });

  it('copes with collections of none, one and two', () => {
    for (const count of [0, 1, 2])
      for (const display of ['spine', 'cover', 'mixed'] as const) {
        const arrangement = arrange(library.slice(0, count), { display });
        expect(arrangement.books).toHaveLength(count);
        expect(arrangement.bookcases).toHaveLength(1);
        expect(faults(arrangement)).toEqual([]);
      }
  });

  it("lets a book's own display win", () => {
    const books = library.slice(0, 40).map((b, i) => ({
      ...b,
      display: i === 3 ? ('cover' as const) : ('spine' as const),
    }));
    const facing = arrange(books, { display: 'mixed' }).books.filter((b) => b.display === 'cover');
    expect(facing.map((b) => b.bookId)).toEqual([books[3]!.id]);
  });

  it('does not depend on the order in which a source lists its books', () => {
    for (const sort of ['author', 'title', 'year', 'category', 'color', 'height'] as const) {
      const options = { sort, group: 'category', display: 'mixed' } as const;
      expect(arrange(library.toReversed(), options)).toEqual(arrange(library, options));
    }
  });

  it('disturbs little when a book is added', () => {
    const before = arrange(library, { display: 'mixed' });
    const places = new Map(before.books.map((b) => [b.bookId, b]));
    const shares: number[] = [];
    for (let i = 0; i < 12; i++) {
      const added = syntheticLibrary(1, `added-${i}`)[0]!;
      const after = arrange([...library, added], { display: 'mixed' });
      let moved = 0;
      for (const book of after.books) {
        const old = places.get(book.bookId);
        if (!old) continue;
        expect(book.size).toEqual(old.size);
        // Its depth on the shelf is its own, wherever it goes.
        if (book.display === old.display) expect(book.z).toBe(old.z);
        if (book.bookcase !== old.bookcase || book.shelf !== old.shelf) moved++;
      }
      shares.push(moved / library.length);
    }
    shares.sort((a, b) => a - b);
    expect(shares[6]).toBeLessThan(0.1);
  });

  it('arranges five thousand books in well under a second', () => {
    const many = syntheticLibrary(5000);
    arrange(many.slice(0, 500));
    const start = performance.now();
    arrange(many, { group: 'category', display: 'mixed' });
    expect(performance.now() - start).toBeLessThan(800);
  });
});

describe('sorting and grouping', () => {
  const book = (
    id: string,
    title: string,
    author: string,
    rest: Partial<ShelfBook> = {},
  ): ShelfBook => ({
    id,
    title,
    author,
    wordCount: 80_000,
    ...rest,
  });
  const books = [
    book('emma', 'Emma', 'Jane Austen', { year: 1815, category: 'Fiction', color: '#a02020' }),
    book('gatsby', 'The Great Gatsby', 'F. Scott Fitzgerald', {
      year: 1925,
      category: 'fiction',
      color: '#2040a0',
    }),
    book('odyssey', 'The Odyssey', 'Homer', { year: -700, category: 'Poetry', color: '#208030' }),
    book('persuasion', 'Persuasion', 'Austen, Jane', {
      year: 1817,
      category: 'Fiction',
      color: '#222222',
    }),
    book('anon', 'A Zoo Story', '', { category: undefined, color: '#c0a020' }),
  ];
  const order = (options: ArrangeOptions) => arrange(books, options).books.map((b) => b.bookId);

  it.each([
    ['title', ['emma', 'gatsby', 'odyssey', 'persuasion', 'anon']],
    ['author', ['emma', 'persuasion', 'gatsby', 'odyssey', 'anon']],
    ['year', ['odyssey', 'emma', 'persuasion', 'gatsby', 'anon']],
    ['category', ['emma', 'persuasion', 'gatsby', 'odyssey', 'anon']],
    ['color', ['emma', 'anon', 'odyssey', 'gatsby', 'persuasion']],
    ['source', ['emma', 'gatsby', 'odyssey', 'persuasion', 'anon']],
  ] as const)('sorts by %s', (sort, expected) => {
    expect(order({ sort })).toEqual(expected);
  });

  it('sorts by height, tallest first', () => {
    const library = syntheticLibrary(80);
    const size = new Map(library.map((b) => [b.id, deriveSize(b).height]));
    const heights = arrange(library, { sort: 'height' }).books.map((b) => size.get(b.bookId)!);
    expect(heights).toEqual(heights.toSorted((a, b) => b - a));
  });

  it('begins each category on a new shelf or bookcase, with a label', () => {
    const options = { group: 'category', sort: 'title' } as const;
    const { shelfLabels, books: placed } = arrange(books, { ...options, groupBreak: 'shelf' });
    expect(shelfLabels.map((l) => l.text)).toEqual(['Fiction', 'Poetry', 'Other']);
    expect(new Set(placed.map((b) => b.shelf)).size).toBe(3);

    const { bookcases } = arrange(books, { ...options, groupBreak: 'bookcase' });
    expect(bookcases.map((c) => c.label)).toEqual(['Fiction', 'Poetry', 'Other']);
  });

  it('labels bookcases with what they hold', () => {
    const library = syntheticLibrary(1200);
    const labels = (options: ArrangeOptions) =>
      arrange(library, options).bookcases.map((c) => c.label);
    expect(arrange(books).bookcases[0]!.label).toBe('A–H');
    for (const label of labels({ sort: 'title' }))
      expect(label).toMatch(/^\p{L}{1,3}(–\p{L}{1,3})?$/u);
    for (const label of labels({ sort: 'year' })) expect(label).toMatch(/^\d{4}–\d{4}$/);
    const grouped = labels({ group: 'category', groupBreak: 'bookcase' });
    expect(grouped[0]).toBe('Art');
    expect(grouped).toContainEqual(expect.stringMatching(/^Fiction A–\p{L}+$/u));
  });
});

describe('rooms', () => {
  it.each(['wall', 'facing', 'alcove'] as const)(
    '%s: bookcases stand clear of each other',
    (layout) => {
      const { bookcases, spec } = arrange(syntheticLibrary(3000), { layout });
      expect(bookcases[0]).toMatchObject({ x: 0, z: 0, rotation: 0 });
      const half = spec.shelfWidth / 2 + spec.board;
      const footprints = bookcases.map(({ x, z, rotation }) => {
        const at = (across: number, out: number): Point => [
          x + across * Math.cos(rotation) + out * Math.sin(rotation),
          z - across * Math.sin(rotation) + out * Math.cos(rotation),
        ];
        return {
          body: [at(-half, 0), at(half, 0), at(half, spec.shelfDepth), at(-half, spec.shelfDepth)],
          // Where a reader stands to see it.
          front: [at(-half, 26), at(half, 26), at(half, 100), at(-half, 100)],
        };
      });
      for (const [i, a] of footprints.entries())
        for (const [j, b] of footprints.entries()) {
          if (i === j) continue;
          expect(overlap(a.body, b.body), `${i} and ${j}`).toBeLessThan(EPSILON);
          if (layout !== 'alcove')
            expect(overlap(a.front, b.body), `${j} before ${i}`).toBeLessThan(EPSILON);
        }
    },
  );
});
