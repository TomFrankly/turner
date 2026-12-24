import { loadManifest, type BookManifest } from '@turner/reading';

export const DEFAULT_BOOK = 'age-of-innocence';

/** Turns `?book=<id>` into a manifest whose URLs are absolute. */
export async function findBook(search: string): Promise<BookManifest> {
  const id = new URLSearchParams(search).get('book') ?? DEFAULT_BOOK;
  const manifest = /^[a-z0-9][a-z0-9-]*$/.test(id)
    ? await loadManifest(`library/${id}.json`)
    : undefined;
  if (!manifest) throw new BookNotFoundError(id);
  return manifest;
}

export class BookNotFoundError extends Error {
  constructor(readonly bookId: string) {
    super(`There is no book called “${bookId}” on this shelf.`);
    this.name = 'BookNotFoundError';
  }
}
