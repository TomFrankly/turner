import type { StyleOverrides } from '@turner/typeset';

/**
 * Everything the reader needs to know about one title. A manifest is data: adding a book means adding
 * one of these, and a catalogue of any kind only has to produce them.
 */
export interface BookManifest {
  id: string;
  /** Shown while the book itself is still loading. */
  title: string;
  author: string;
  /** The parsed `Book`, as JSON. Resolved against the manifest's own URL, like every URL here. */
  book: string;
  /** The jacket specification, as JSON. */
  cover: string;
  /** Overrides for the typesetter's defaults. */
  style?: StyleOverrides;
  /**
   * Page count of the finished layout. Lets the closed book lie on the desk at its true thickness before
   * the text has been set. A stale value costs one swap of the closed book, nothing more.
   */
  pages?: number;
}

export const DEFAULT_BOOK = 'age-of-innocence';

/** Turns `?book=<id>` into a manifest whose URLs are absolute. */
export async function loadManifest(search: string, baseUrl: string): Promise<BookManifest> {
  const id = new URLSearchParams(search).get('book') ?? DEFAULT_BOOK;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new BookNotFoundError(id);

  const url = new URL(`library/${id}.json`, baseUrl);
  const response = await fetch(url);
  // Static hosts and development servers may answer a missing file with an HTML page and a 200.
  if (!response.ok || !response.headers.get('content-type')?.includes('json'))
    throw new BookNotFoundError(id);

  const manifest = (await response.json()) as BookManifest;
  return {
    ...manifest,
    book: new URL(manifest.book, url).href,
    cover: new URL(manifest.cover, url).href,
  };
}

export class BookNotFoundError extends Error {
  constructor(readonly bookId: string) {
    super(`There is no book called “${bookId}” on this shelf.`);
    this.name = 'BookNotFoundError';
  }
}
