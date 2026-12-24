import type { ShelfBook } from '@turner/core';
import { jsonSource } from '@turner/library';
import { loadManifest } from '@turner/reading';

/** Books that stand on the shelves together, and where their words are. */
export interface Collection {
  name: string;
  title: string;
  books: readonly ShelfBook[];
  canRead(book: ShelfBook): boolean;
  /** The URL of a book's text as JSON. Rejects with a message for the reader. */
  textOf(book: ShelfBook): Promise<string>;
}

export const loadCollections = (): Promise<Collection[]> => Promise.all([classics(), notes()]);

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

/** What `scripts/vite-notes.ts` makes of the pages in `notes/`. */
async function notes(): Promise<Collection> {
  const base = new URL('notes/', document.baseURI);
  const response = await fetch(new URL('library.json', base));
  if (!response.ok) throw new Error('The notes could not be found.');
  const { books } = (await response.json()) as { books: ShelfBook[] };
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
