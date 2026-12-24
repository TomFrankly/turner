import { type ArrangeOptions, compareTitles } from '@turner/library';
import type { ShelfBook } from '@turner/core';
import type { Scale } from './ui/scale-row.ts';

/** What a reader can choose about the shelves. */
export type ShelfChoices = Pick<ArrangeOptions, 'display' | 'sort' | 'group'>;

interface Choice<K extends keyof ShelfChoices> extends Scale {
  key: K;
  steps: readonly { name: string; value: NonNullable<ShelfChoices[K]> }[];
}

export const SHELF_OPTIONS = [
  {
    key: 'display',
    label: 'Show',
    steps: [
      { value: 'spine', name: 'Spines' },
      { value: 'mixed', name: 'Spines and covers' },
      { value: 'cover', name: 'Covers' },
    ],
    round: true,
  } satisfies Choice<'display'>,
  {
    key: 'sort',
    label: 'Order',
    steps: [
      { value: 'author', name: 'By author' },
      { value: 'title', name: 'By title' },
      { value: 'year', name: 'By year' },
      { value: 'color', name: 'By colour' },
    ],
    round: true,
  } satisfies Choice<'sort'>,
  {
    key: 'group',
    label: 'Together',
    steps: [
      { value: 'none', name: 'All books' },
      { value: 'category', name: 'Each subject' },
      { value: 'author', name: 'Each author' },
    ],
    round: true,
  } satisfies Choice<'group'>,
] as const;

export type ShelfOption = (typeof SHELF_OPTIONS)[number];

export function shelfStep(choices: ShelfChoices, { key, steps }: ShelfOption): number {
  return Math.max(
    0,
    steps.findIndex(({ value }) => value === choices[key]),
  );
}

export function changeShelf(choices: ShelfChoices, option: ShelfOption, by: 1 | -1): ShelfChoices {
  const { key, steps } = option;
  const next = (shelfStep(choices, option) + by + steps.length) % steps.length;
  return { ...choices, [key]: steps[next]!.value };
}

/** Makes sense of remembered choices, whatever an earlier version kept. */
export function readShelfChoices(stored: unknown, usual: ShelfChoices): ShelfChoices {
  const known = (typeof stored === 'object' && stored) || {};
  const choices: Record<string, unknown> = { ...usual };
  for (const { key, steps } of SHELF_OPTIONS) {
    const value = (known as Record<string, unknown>)[key];
    if (steps.some((step) => step.value === value)) choices[key] = value;
  }
  return choices;
}

/** Letters without their accents, in lower case. */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘']/g, '').toLowerCase();

/** Books whose title or author has words that begin with each word asked for, the closest first. */
export function findBooks(
  books: readonly ShelfBook[],
  query: string,
  limit = Infinity,
): ShelfBook[] {
  const wanted = plain(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!wanted.length) return [];
  const found: { book: ShelfBook; rank: number }[] = [];
  for (const book of books) {
    const title = plain(book.title).split(/[^\p{L}\p{N}]+/u);
    const author = plain(book.author).split(/[^\p{L}\p{N}]+/u);
    const words = [...title, ...author];
    if (!wanted.every((want) => words.some((word) => word.startsWith(want)))) continue;
    const opening = title.findIndex((word) => word.startsWith(wanted[0]!));
    found.push({ book, rank: opening < 0 ? 50 : opening });
  }
  return found
    .sort((a, b) => a.rank - b.rank || compareTitles(a.book.title, b.book.title))
    .slice(0, limit)
    .map(({ book }) => book);
}
