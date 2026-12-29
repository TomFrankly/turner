import type { ShelfBook } from '@turner/core';
import { jsonSource } from '@turner/library';
import { loadManifest } from '@turner/reading';
import { MadeHere } from './made-here.ts';

/** Books that stand on the shelves or lie in the cabinet together, and where their words are. */
export interface Collection {
  name: string;
  title: string;
  books: readonly ShelfBook[];
  /** For notes in a filing cabinet: which is where, and what the reader adds. */
  cabinet?: MadeHere;
  canRead(book: ShelfBook): boolean;
  /** The URL of a book's text as JSON. Rejects with a message for the reader. */
  textOf(book: ShelfBook): Promise<string>;
}

export const loadCollections = (): Promise<Collection[]> =>
  Promise.all([classics(), notes(), cabinet()]);

async function classics(): Promise<Collection> {
  return {
    name: 'classics',
    title: 'Classics',
    books: await jsonSource('books/library.json').load(),
    // The other books say where their words are to be had, but that site answers no other pages.
    canRead: ({ text }) => text?.kind === 'manifest',
    async textOf({ title, text }) {
      const manifest = text?.kind === 'manifest' ? await loadManifest(text.url) : undefined;
      if (!manifest) throw new Error(`The text of “${title}” could not be found.`);
      return manifest.book;
    },
  };
}

/** What `scripts/vite-notes.ts` makes of a directory of pages. */
async function listed<List>(name: string): Promise<{ base: URL; list: List }> {
  const base = new URL(`${name}/`, document.baseURI);
  const response = await fetch(new URL('library.json', base));
  if (!response.ok) throw new Error('The notes could not be found.');
  return { base, list: (await response.json()) as List };
}

async function cabinet(): Promise<Collection> {
  const { base, list } = await listed<{
    books: ShelfBook[];
    tags: { title: string; icon: string; color: string }[];
    tagged: Record<string, string[]>;
  }>('cabinet');
  const { books, tags, tagged } = list;
  const made = new MadeHere(
    books.map((book) => ({ book, tagIds: tagged[book.id] ?? [] })),
    tags.map(({ title, color, icon: emoji }) => ({ id: title, title, color, icon: { emoji } })),
  );
  return {
    name: 'cabinet',
    title: 'Filing cabinet',
    get books() {
      return made.books;
    },
    cabinet: made,
    canRead: () => true,
    textOf: async ({ id }) => new URL(`${id}.json`, base).href,
  };
}

async function notes(): Promise<Collection> {
  const { base, list } = await listed<{ books: ShelfBook[] }>('notes');
  const { books } = list;
  return {
    name: 'notes',
    title: 'Notes',
    books: books.map((book) => ({
      ...book,
      // Edge on, a few sheets show nothing of themselves.
      display: 'cover',
      ...(book.coverUrl && { coverUrl: new URL(book.coverUrl, base).href }),
    })),
    canRead: () => true,
    textOf: async ({ id }) => new URL(`${id}.json`, base).href,
  };
}
