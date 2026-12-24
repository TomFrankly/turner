import type { ShelfBook } from '@turner/core';
import { colorRank, deriveColor } from './color.ts';
import { authorIdentity, authorSurname, compareText, givenNames, sortTitle } from './names.ts';
import { deriveSize } from './size.ts';

export type SortKey = 'title' | 'author' | 'year' | 'category' | 'color' | 'height' | 'source';
export type GroupKey = 'none' | 'category' | 'author';

export interface Shelved {
  book: ShelfBook;
  /** What the group is called. */
  group?: string;
  /** The words the book is filed under, as far as the sort has any. */
  heading: { title: string; author: string };
}

const UNFILED = 'Other';

type Comparison = (a: Entry, b: Entry) => number;
interface Entry extends Shelved {
  rank: number;
  given: string;
  category: string;
  year: number;
}

const byText =
  (read: (entry: Entry) => string): Comparison =>
  (a, b) => {
    const [x, y] = [read(a), read(b)];
    // Books that lack the value come last.
    return x && y ? compareText(x, y) : Number(!x) - Number(!y);
  };
const byTitle = byText((e) => e.heading.title);
const byAuthor = byText((e) => e.heading.author);
const byCategory = byText((e) => e.category);
const byYear: Comparison = (a, b) => (a.year === b.year ? 0 : a.year - b.year);
const byRank: Comparison = (a, b) => a.rank - b.rank;

const ORDERS: Record<SortKey, Comparison[]> = {
  title: [byTitle, byAuthor],
  author: [byAuthor, byText((e) => e.given), byYear, byTitle],
  year: [byYear, byAuthor, byTitle],
  category: [byCategory, byAuthor, byYear, byTitle],
  color: [byRank, byTitle],
  height: [byRank, byAuthor, byTitle],
  source: [],
};

/** Sorts within groups, and the groups by name. Equal books fall back on their ids, not on their input order. */
export function orderBooks(books: readonly ShelfBook[], sort: SortKey, group: GroupKey): Shelved[] {
  const names = new Map<string, string>();
  const entries = books.map((book): Entry => {
    const author = authorSurname(book.author);
    const category = book.category?.trim() ?? '';
    const entry: Entry = {
      book,
      heading: { title: sortTitle(book.title, book.language), author },
      given: givenNames(book.author),
      category,
      year: book.year ?? Infinity,
      rank:
        sort === 'color'
          ? colorRank(deriveColor(book))
          : sort === 'height'
            ? -deriveSize(book).height
            : 0,
    };
    if (group !== 'none') {
      const name = group === 'author' ? author : category;
      const key = group === 'author' ? authorIdentity(book.author) : name.toLowerCase();
      // "Poetry" and "poetry" are one group, under the first spelling met.
      if (!names.has(key)) names.set(key, name);
      entry.group = names.get(key) || UNFILED;
    }
    return entry;
  });

  const order: Comparison[] = [...ORDERS[sort]];
  if (group !== 'none') {
    order.unshift((a, b) => {
      if (a.group === b.group) return 0;
      const last = Number(a.group === UNFILED) - Number(b.group === UNFILED);
      return last || compareText(a.group!, b.group!) || (a.group! < b.group! ? -1 : 1);
    });
  }
  if (sort !== 'source') order.push((a, b) => (a.book.id < b.book.id ? -1 : 1));
  return entries.sort((a, b) => {
    for (const compare of order) {
      const result = compare(a, b);
      if (result) return result;
    }
    return 0;
  });
}
