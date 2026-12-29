import { withEdits, type Book, type BookSaver } from '@turner/core';
import { fromRows, type Filer, type Filing } from '@turner/library';
import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  DataSourceState,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';
import type { NotionPage, NotionPageData } from '@notionhq/custom-blocks/pages';
import { Bell } from './bell.ts';
import { blankBook, FirstLine, MadePages } from './blank.ts';
import { followRows } from './follow-rows.ts';
import { addRow, hasColumn, NewRows, Refusal, today, words } from './new-rows.ts';
import { Outbox, pagesWithEdits } from './outbox.ts';
import { NotSaved, PageSaver, type PageDesk } from './page-saver.ts';
import { RowFiles, type RowFile } from './row-files.ts';
import {
  bookFiles,
  columns,
  coverFiles,
  editsText,
  iconFiles,
  rowValues,
  UNTITLED,
} from './rows.ts';
import { Texts } from './texts.ts';
import type { PageBook } from './view.ts';

export type LibraryState =
  | { kind: 'loading' }
  /** No data source has been chosen for this block. */
  | { kind: 'unbound' }
  /** The viewer may not open the data source, or has not approved the block's access to it. */
  | { kind: 'forbidden' }
  | { kind: 'failed'; message: string }
  /** `truncated`: the data source has more books than Notion returns. */
  | {
      kind: 'ready';
      books: PageBook[];
      truncated: boolean;
      /** Of a cabinet: where the notes are. */
      filing?: Filing;
      /** Why no note has a tag, if the reason is not that nobody gave it one. `elsewhere`: other pages than these tags. */
      untagged?: 'unbound' | 'forbidden' | 'failed' | 'elsewhere';
    };

/** Where the books come from, and what they are made of. */
export interface LibrarySource {
  subscribe(listener: (state: LibraryState) => void): () => void;
  /** Takes new books, if the viewer may add any. What it offers changes with the state. */
  readonly filer?: Filer;
  /** The row that a book came from. */
  page(bookId: string): NotionPage | undefined;
  loadBook(bookId: string): Promise<Book>;
  saver(bookId: string): BookSaver | undefined;
  flush(): void;
  loadImage(bookId: string, src: string): Promise<Blob>;
  coverUrl(bookId: string, failed?: string): Promise<string | undefined>;
  iconUrl(bookId: string, failed?: string): Promise<string | undefined>;
}

/** The pages of a Notion data source, kept up to date, as books. */
export class NotionLibrary implements LibrarySource {
  readonly #source: NotionDataSource;
  readonly #reach: { fromBothEnds?: boolean };
  readonly #covers = new RowFiles(coverFiles);
  readonly #icons = new RowFiles(iconFiles);
  readonly #texts = new Texts();
  #books = new Map<string, PageBook>();
  #rows = new Map<string, DataSourceQueryItem>();
  readonly #outboxes = new Map<string, Outbox>();
  /** For edits left from an earlier visit. */
  #hasLooked = false;
  readonly #bell = new Bell();
  readonly #savers = new Map<string, PageSaver>();
  readonly #new = new NewRows();
  readonly #made = new MadePages();
  readonly #firstLines = new Map<string, FirstLine>();
  #binding: DataSourceState = { status: 'success', type: 'loading' };
  #snapshot: DataSourceQuerySnapshot | undefined;
  #isRefused = false;
  #tell: () => void = () => {};

  constructor(source: NotionDataSource, reach: { fromBothEnds?: boolean } = {}) {
    this.#source = source;
    this.#reach = reach;
  }

  page(bookId: string): NotionPage | undefined {
    return this.#rows.get(bookId)?.page;
  }

  row(bookId: string): NotionPageData | undefined {
    return this.#rows.get(bookId)?.data;
  }

  async loadBook(bookId: string): Promise<Book> {
    const book = this.#books.get(bookId);
    if (!book) throw new Error('This book is no longer in the library');
    const isBlank = this.#isBlank(bookId);
    const text = isBlank
      ? blankBook(book.title === UNTITLED ? '' : book.title)
      : await this.#texts.load(book);
    if (!isBlank && !this.#texts.pages.known(bookId)) return text;
    // What the reader wrote last time may still be on its way.
    return this.#firstLine(bookId).in(withEdits(text, this.#outbox(bookId).all()));
  }

  /** Whether the page was made here and the Worker has not published its text yet. */
  #isBlank(bookId: string): boolean {
    return !this.#texts.pages.known(bookId) && this.#made.has(bookId);
  }

  #firstLine(bookId: string): FirstLine {
    let line = this.#firstLines.get(bookId);
    if (!line) this.#firstLines.set(bookId, (line = new FirstLine()));
    return line;
  }

  /** Whether a page can be added that can then be written in. */
  get canAdd(): boolean {
    return (
      !this.#isRefused &&
      hasColumn(this.#binding, 'edits', 'rich_text') &&
      hasColumn(this.#binding, 'book', 'files')
    );
  }

  /** @param tagIds pages that its Tags are to lead to */
  async add({
    title,
    tagIds,
    color,
  }: Parameters<NonNullable<Filer['createNote']>>[0]): Promise<PageBook> {
    try {
      const item = await addRow(
        this.#source,
        this.#binding,
        {
          title: words('title', title.trim()),
          date: { type: 'date', date: { start: today() } },
          ...(tagIds.length > 0 && {
            tags: { type: 'relation', relation: tagIds.map((id) => ({ id })) },
          }),
          ...(color && { colour: words('rich_text', color) }),
        },
        'The note',
      );
      const { pageId } = item.page.target;
      this.#made.add(pageId);
      this.#new.add(item);
      this.#tell();
      const book = this.#books.get(pageId);
      if (!book) throw new Refusal('The note was made, but cannot be shown here.', false);
      return book;
    } catch (error) {
      if (error instanceof Refusal && error.isFinal) {
        this.#isRefused = true;
        this.#tell();
      }
      throw error;
    }
  }

  /** Takes what readers write in a book, if the page has a property for that. */
  saver(bookId: string): BookSaver | undefined {
    if (editsText(this.row(bookId)) === undefined) return undefined;
    if (!this.#texts.pages.known(bookId) && !this.#isBlank(bookId)) return undefined;
    let saver = this.#savers.get(bookId);
    if (!saver) {
      saver = new PageSaver(this.#outbox(bookId), this.#desk(bookId));
      this.#savers.set(bookId, saver);
      saver.check();
    }
    return this.#firstLine(bookId).for(saver);
  }

  /** Sends what readers have written and not yet sent. The page may be about to go. */
  flush(): void {
    for (const saver of this.#savers.values()) saver.flush();
  }

  #outbox(bookId: string): Outbox {
    let outbox = this.#outboxes.get(bookId);
    if (!outbox) this.#outboxes.set(bookId, (outbox = new Outbox(bookId)));
    return outbox;
  }

  #desk(bookId: string): PageDesk {
    let file: RowFile | undefined;
    const page = (): NotionPage => {
      const page = this.page(bookId);
      if (!page) throw new NotSaved('This page is no longer in the library', false);
      return page;
    };
    return {
      read: async () => {
        const result = await page().get();
        if (result.status === 'error') throw notSaved(result.error);
        [file] = bookFiles(result.data);
        return { edits: editsText(result.data), book: file?.name };
      },
      ledger: async () => (file ? this.#texts.ledger(file) : { done: {}, made: {} }),
      write: async (edits) => {
        const result = await page().updateByKey({
          properties: { edits: words('rich_text', edits) },
        });
        if (result.status === 'error') throw notSaved(result.error);
      },
      announce: (isLast) => this.#bell.ring(bookId, isLast),
    };
  }

  async loadImage(bookId: string, src: string): Promise<Blob> {
    return this.#texts.image(bookId, src);
  }

  async coverUrl(bookId: string, failed?: string): Promise<string | undefined> {
    return (await this.#covers.resolve(bookId, failed))?.url;
  }

  async iconUrl(bookId: string, failed?: string): Promise<string | undefined> {
    return (await this.#icons.resolve(bookId, failed))?.url;
  }

  subscribe(listener: (state: LibraryState) => void): () => void {
    const update = () => {
      const problem = problemOf(this.#binding, this.#snapshot);
      if (problem) return listener(problem);
      const { items, hasMore } = this.#snapshot!;
      listener({ kind: 'ready', books: this.#read(this.#new.with(items)), truncated: hasMore });
    };
    this.#tell = update;
    const stopBinding = this.#source.subscribe((state) => {
      this.#binding = state;
      update();
    });
    const stopQuery = followRows(
      this.#source,
      (next) => {
        this.#snapshot = next;
        update();
      },
      this.#reach,
    );
    return () => {
      stopBinding();
      stopQuery();
    };
  }

  #read(items: DataSourceQueryItem[]): PageBook[] {
    this.#covers.update(items);
    this.#icons.update(items);
    this.#texts.pages.update(items);
    this.#rows = new Map(items.map((item) => [item.page.target.pageId, item]));
    const books = fromRows(
      items.map((item) => {
        const id = item.page.target.pageId;
        const cover = this.#covers.known(id)?.url;
        return { ...rowValues(item), cover, words: this.#texts.wordCount(id) };
      }),
      columns,
    ).map((book): PageBook => {
      const isBlank = this.#isBlank(book.id);
      if (!isBlank) this.#made.forget(book.id);
      return { ...book, readable: isBlank || this.#texts.has(book) };
    });
    this.#books = new Map(books.map((book) => [book.id, book]));
    if (!this.#hasLooked && items.length > 0) {
      this.#hasLooked = true;
      for (const id of pagesWithEdits([...this.#rows.keys()])) this.saver(id);
    }
    for (const saver of this.#savers.values()) saver.check();
    return books;
  }
}

/** Codes of failures that the reader cannot get past by waiting. */
const final = new Set([
  'permission_denied',
  'grant_required',
  'operation_not_allowed',
  'unmapped_property',
  'does_not_exist',
]);

const notSaved = ({ code, message }: { code: string; message: string }): NotSaved =>
  new NotSaved(
    code === 'permission_denied' || code === 'operation_not_allowed'
      ? 'You can read this page in Notion, but not change it.'
      : code === 'grant_required'
        ? 'This block has not been allowed to change pages.'
        : message,
    final.has(code),
  );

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
