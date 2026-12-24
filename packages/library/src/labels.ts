import type { FilledShelf } from './arrange.ts';
import type { GroupKey, Shelved, SortKey } from './order.ts';

/** Names on a bookcase before the label gives the first and last only. */
const MOST_NAMES = 3;
const LONGEST_PREFIX = 3;

/** What to write on each bookcase, such as "Fiction A–F", "Drama · Essays" or "1813–1860". */
export function caseLabels(
  shelves: readonly FilledShelf[],
  sort: SortKey,
  group: GroupKey,
): (string | undefined)[] {
  const cases: Shelved[][] = [];
  for (const { bookcase, contents } of shelves)
    (cases[bookcase] ??= []).push(...contents.map((volume) => volume.shelved));

  return cases.map((books, i) => {
    const first = books[0]!;
    const before = cases[i - 1]?.at(-1);
    const after = cases[i + 1]?.[0];

    // Authors are their own headings: "A–F" says it, where "Austen – Forster" would only say it longer.
    if (group === 'author') return alphabet(books, before, after, 'author');
    const names = [...new Set(books.map((b) => (group === 'none' ? b.book.category : b.group)))];
    const listed = group === 'category' || sort === 'category' ? listNames(names) : undefined;
    if (group === 'category' && names.length === 1) {
      const spills = before?.group === first.group || after?.group === first.group;
      if (!spills) return listed;
      const beside = (book?: Shelved) => (book?.group === first.group ? book : undefined);
      const range = rangeOf(books, beside(before), beside(after), sort);
      return range ? `${listed} ${range}` : listed;
    }
    return listed ?? rangeOf(books, before, after, sort);
  });
}

function listNames(names: (string | undefined)[]): string | undefined {
  const known = names.filter((name) => name !== undefined && name !== '');
  if (known.length > MOST_NAMES) return `${known[0]} – ${known.at(-1)}`;
  return known.join(' · ') || undefined;
}

function rangeOf(
  books: Shelved[],
  before: Shelved | undefined,
  after: Shelved | undefined,
  sort: SortKey,
): string | undefined {
  if (sort === 'title' || sort === 'author') return alphabet(books, before, after, sort);
  if (sort !== 'year') return undefined;
  const [from, to] = [books[0]!.book.year, books.at(-1)!.book.year];
  if (from === undefined) return undefined;
  if (to === undefined) return `From ${yearName(from)}`;
  return from === to ? yearName(from) : `${yearName(from)}–${yearName(to)}`;
}

const yearName = (year: number): string => (year < 0 ? `${-year} BC` : String(year));

/** As few letters as tell this bookcase from the next: "A–F", or "Da–De" where D fills several. */
function alphabet(
  books: Shelved[],
  before: Shelved | undefined,
  after: Shelved | undefined,
  by: 'title' | 'author',
): string | undefined {
  // Books without the heading stand at the end, and have no say.
  const named = books.filter((book) => book.heading[by]);
  if (!named.length) return undefined;
  const start = prefix(named[0]!.heading[by], before?.heading[by]);
  const end = prefix(named.at(-1)!.heading[by], after?.heading[by]);
  return start === end ? start : `${start}–${end}`;
}

function prefix(word: string, neighbour = ''): string {
  let length = 1;
  while (
    length < LONGEST_PREFIX &&
    word.slice(0, length).toLowerCase() === neighbour.slice(0, length).toLowerCase()
  )
    length++;
  const text = word.slice(0, length).trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
