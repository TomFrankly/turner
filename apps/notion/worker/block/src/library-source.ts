import type { Book } from '@turner/core';
import { fromRows } from '@turner/library';
import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  DataSourceState,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';
import type { NotionPage } from '@notionhq/custom-blocks/pages';
import { RowFiles } from './row-files.ts';
import { columns, coverFiles, iconFiles, pageIcon, plainValue, rowValues } from './rows.ts';
import { Texts } from './texts.ts';
import type { PageBook } from './view.ts';

/** The most rows that Notion returns for one query. There is no way to ask for the next ones. */
export const rowLimit = 999;

export type LibraryState =
  | { kind: 'loading' }
  /** No data source has been chosen for this block. */
  | { kind: 'unbound' }
  /** The viewer may not open the data source, or has not approved the block's access to it. */
  | { kind: 'forbidden' }
  | { kind: 'failed'; message: string }
  /** `truncated`: the data source has more books than Notion returns. */
  | { kind: 'ready'; books: PageBook[]; truncated: boolean };

/** The pages of a Notion data source, kept up to date, as books. */
export class NotionLibrary {
  readonly #source: NotionDataSource;
  readonly #covers = new RowFiles(coverFiles);
  readonly #icons = new RowFiles(iconFiles);
  readonly #texts = new Texts();
  #books = new Map<string, PageBook>();
  #pages = new Map<string, NotionPage>();

  constructor(source: NotionDataSource) {
    this.#source = source;
  }

  /** The row that a book came from. */
  page(bookId: string): NotionPage | undefined {
    return this.#pages.get(bookId);
  }

  async loadBook(bookId: string): Promise<Book> {
    const book = this.#books.get(bookId);
    if (!book) throw new Error('This book is no longer in the library');
    return this.#texts.load(book);
  }

  async loadImage(bookId: string, src: string): Promise<Blob> {
    return this.#texts.image(bookId, src);
  }

  async coverUrl(bookId: string, failed?: string): Promise<string | undefined> {
    return (await this.#covers.resolve(bookId, failed))?.url;
  }

  async iconUrl(bookId: string): Promise<string | undefined> {
    return (await this.#icons.resolve(bookId))?.url;
  }

  subscribe(listener: (state: LibraryState) => void): () => void {
    let binding: DataSourceState = { status: 'success', type: 'loading' };
    let snapshot: DataSourceQuerySnapshot | undefined;
    const update = () => {
      const problem = problemOf(binding, snapshot);
      if (problem) return listener(problem);
      const { items, hasMore } = snapshot!;
      listener({ kind: 'ready', books: this.#read(items), truncated: hasMore });
    };
    const stopBinding = this.#source.subscribe((state) => {
      binding = state;
      update();
    });
    // Sorted so that when there are too many books, the same ones are always shown.
    const stopQuery = this.#source
      .createQuery({ sorts: [{ key: 'title', direction: 'ascending' }] })
      .subscribe({
        limit: rowLimit,
        onSnapshot(next) {
          snapshot = next;
          update();
        },
      });
    return () => {
      stopBinding();
      stopQuery();
    };
  }

  #read(items: DataSourceQueryItem[]): PageBook[] {
    this.#covers.update(items);
    this.#icons.update(items);
    this.#texts.pages.update(items);
    this.#pages = new Map(items.map(({ page }) => [page.target.pageId, page]));
    const rows = new Map(items.map(({ page, data }) => [page.target.pageId, data]));
    const books = fromRows(
      items.map((item) => {
        const id = item.page.target.pageId;
        const cover = this.#covers.known(id)?.url;
        return { ...rowValues(item), cover, words: this.#texts.wordCount(id) };
      }),
      columns,
    ).map((book): PageBook => {
      const data = rows.get(book.id)!;
      const icon = pageIcon(data);
      const date = plainValue(data.getPropertyByKey('date'));
      return {
        ...book,
        ...(icon && { icon }),
        ...(typeof date === 'string' && { date }),
        readable: this.#texts.has(book),
      };
    });
    this.#books = new Map(books.map((book) => [book.id, book]));
    return books;
  }
}

/** What stands in the way of showing books, if anything. */
export function problemOf(
  binding: DataSourceState,
  snapshot: DataSourceQuerySnapshot | undefined,
): Exclude<LibraryState, { kind: 'ready' }> | undefined {
  if (binding.status === 'success') {
    if (binding.type === 'not_bound') return { kind: 'unbound' };
    if (binding.type === 'unavailable') return { kind: 'forbidden' };
  }
  const error = snapshot?.error ?? (binding.status === 'error' ? binding.error : undefined);
  switch (error?.code) {
    case undefined:
      break;
    case 'unmapped_data_source':
      return { kind: 'unbound' };
    case 'data_source_inaccessible':
    case 'permission_denied':
    case 'grant_required':
      return { kind: 'forbidden' };
    default:
      // Rows that arrived before the connection failed are still worth showing.
      if (!snapshot?.items.length) return { kind: 'failed', message: error!.message };
  }
  if (!snapshot || (snapshot.status === 'loading' && !snapshot.items.length))
    return { kind: 'loading' };
  return undefined;
}
