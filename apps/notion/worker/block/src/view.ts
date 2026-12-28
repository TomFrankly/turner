import type { Book, ShelfBook } from '@turner/core';
import type { Filing } from '@turner/library';

/**
 * What draws the library. The rest of the block knows nothing else about it, so a list and a room full of bookcases are
 * interchangeable.
 */
export interface LibraryView {
  /** From the first `setBooks`, whether the library could be drawn. Rejects where another view is needed. */
  ready?: Promise<void>;
  /**
   * Shows these books, called again whenever a row changes. A book keeps its `id` between calls. With a filing, they are
   * notes in a cabinet, now and in every other call.
   */
  setBooks(books: PageBook[], filing?: Filing): void;
  setTheme(theme: 'light' | 'dark'): void;
  dispose(): void;
}

export type CreateLibraryView = (host: HTMLElement, services: LibraryServices) => LibraryView;

/** A page of the data source as a book. Its title, icon and `coverUrl` are what a jacket can be made from. */
export interface PageBook extends ShelfBook {
  /** Whether `loadBook` can be expected to work. */
  readable: boolean;
}

export interface LibraryServices {
  /** `block`: on a page, among other content; its height follows the content. `page`: fills the window. */
  readonly form: 'block' | 'page';
  /** Tells this instance of the block from the others in a browser. */
  readonly instance: string;
  /** The words. Rejects with a message for the reader. */
  loadBook(bookId: string): Promise<Book>;
  /**
   * A picture in the book, by the `src` of its block, which is a name and not an address. Bound to a book, this is the
   * `ImageLoader` that `measureImages` and `PagePainter` of `@turner/typeset` take. Rejects when the picture is gone;
   * they put its caption or an empty frame there.
   */
  loadImage(bookId: string, src: string): Promise<Blob>;
  /**
   * An address from which a cover can be loaded now. Prefer it to `ShelfBook.coverUrl`, which may have expired; pass an
   * address that failed to get another. `undefined` when the book has no cover that this block can load.
   */
  coverUrl(bookId: string, failed?: string): Promise<string | undefined>;
  /** The same for the page's icon, where that is a picture. Also for a drawer, by its ID. */
  iconUrl(bookId: string, failed?: string): Promise<string | undefined>;
  /** Follows a link in a text. Notion does not let a block open windows of its own. */
  openLink(href: string): void;
  /** Opens the book's page in Notion, beside this one. */
  openPage(bookId: string): void;
}
