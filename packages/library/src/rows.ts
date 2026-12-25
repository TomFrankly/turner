import type { BookDisplay, BookSize, BookText, ShelfBook } from '@turner/core';
import {
  readBoolean,
  readDate,
  readIcon,
  readLength,
  readNumber,
  readPositive,
  readText,
  readUrl,
  readYear,
} from './cells.ts';
import { parseColor } from './color.ts';
import { bookIdentity } from './names.ts';

/**
 * One record of a table: a plain object keyed by column (SQLite, CSV), a row from a Notion custom block's query
 * (`{ page, data }`), or a page of the Notion REST API (`{ id, properties }`).
 */
export type Row = object;

/** The column that holds each fact, by name, Notion property key or property id. Only the title is required. */
export interface ColumnMapping {
  title: string;
  /** Without one, the row's own id is used, or failing that the title and author. */
  id?: string;
  author?: string;
  /** A year, or any date. */
  year?: string;
  /** The day a note or a diary is about, or was written. A date object, or text in the form of ISO 8601. */
  date?: string;
  language?: string;
  pageCount?: string;
  wordCount?: string;
  category?: string;
  coverUrl?: string;
  /** An emoji, or the address of a small picture. Without one, a Notion page's own icon is used. */
  icon?: string;
  color?: string;
  /** "Cover" or a ticked box stands the book face out. */
  display?: string;
  /** Centimetres, or a number with its unit: "8.5 in". */
  width?: string;
  height?: string;
  thickness?: string;
  /** Project Gutenberg number, or the address of the book's page there. */
  gutenbergId?: string;
  /** Address of a reader manifest. Preferred over `gutenbergId`. */
  manifestUrl?: string;
  url?: string;
}

export interface SkippedRow {
  /** Counted from 0. */
  index: number;
  reason: string;
}

export interface ReadResult {
  books: ShelfBook[];
  skipped: SkippedRow[];
}

export const fromRows = (rows: Iterable<Row>, mapping: ColumnMapping): ShelfBook[] =>
  readRows(rows, mapping).books;

/** Like `fromRows`, but also says which rows were left out and why. */
export function readRows(rows: Iterable<Row>, mapping: ColumnMapping): ReadResult {
  const books: ShelfBook[] = [];
  const skipped: SkippedRow[] = [];
  const ids = new Set<string>();
  let index = -1;
  for (const row of rows) {
    index++;
    try {
      const book = readBook(row, mapping);
      if (typeof book === 'string') {
        skipped.push({ index, reason: book });
        continue;
      }
      const { id, isOwn } = identify(row, mapping, book);
      if (isOwn && ids.has(id)) {
        skipped.push({ index, reason: `The id “${id}” is already taken` });
        continue;
      }
      // A second copy of a book is still a book.
      let unique = id;
      for (let copy = 2; ids.has(unique); copy++) unique = `${id}#${copy}`;
      ids.add(unique);
      books.push({ id: unique, ...book });
    } catch (error) {
      skipped.push({ index, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { books, skipped };
}

/** The book, or why the row is not one. */
function readBook(row: Row, mapping: ColumnMapping): Omit<ShelfBook, 'id'> | string {
  if (typeof row !== 'object' || row === null) return 'Not a record';
  const page = pageOf(row);
  if (page && (page.inTrash === true || page.in_trash === true)) return 'In the trash';

  const cell = (field: keyof ColumnMapping): unknown => {
    const column = mapping[field];
    return column === undefined ? undefined : readCell(row, column);
  };
  const title = readText(cell('title'));
  if (!title) return 'No title';

  const pages = readPositive(cell('pageCount'));
  const words = readPositive(cell('wordCount'));
  const color = readText(cell('color'))
    ?.toLowerCase()
    .replace(/(?<=^[a-z ]*) /g, '');
  return defined({
    title,
    author: readText(cell('author')) ?? '',
    year: readYear(cell('year')),
    date: readDate(cell('date')),
    language: readText(cell('language')),
    pageCount: pages && Math.round(pages),
    wordCount: words && Math.round(words),
    category: readText(cell('category')),
    coverUrl: readUrl(cell('coverUrl')) ?? readUrl(page?.cover),
    icon: readIcon(cell('icon')) ?? readIcon(page?.icon),
    color: color && parseColor(color) ? color : undefined,
    size: readSize(cell),
    display: readDisplay(cell('display')),
    text: readBookText(cell),
    url: readUrl(cell('url')) ?? readUrl(page?.url),
  });
}

function identify(
  row: Row,
  mapping: ColumnMapping,
  book: Omit<ShelfBook, 'id'>,
): { id: string; isOwn: boolean } {
  const own = mapping.id === undefined ? rowId(row) : readText(readCell(row, mapping.id));
  return own ? { id: own, isOwn: true } : { id: bookIdentity(book), isOwn: false };
}

function rowId(row: Row): string | undefined {
  const { page, id } = row as { page?: { target?: { pageId?: unknown } }; id?: unknown };
  return readText(page?.target?.pageId) ?? readText(id);
}

type Lookup = (column: string) => unknown;
interface NotionPageLike extends Record<string, unknown> {
  getPropertyByKey?: Lookup;
  getPropertyById?: Lookup;
  properties?: Record<string, unknown>;
}

/** The Notion page in a row, if it holds one. */
function pageOf(row: Row): NotionPageLike | undefined {
  const { data } = row as { data?: unknown };
  const page = (typeof data === 'object' && data !== null ? data : row) as NotionPageLike;
  return page.getPropertyByKey || page.object === 'page' ? page : undefined;
}

function readCell(row: Row, column: string): unknown {
  const page = pageOf(row);
  if (page?.getPropertyByKey)
    return page.getPropertyByKey(column) ?? page.getPropertyById?.(column) ?? undefined;
  if (page?.properties) {
    const named = page.properties[column];
    return (
      named ?? Object.values(page.properties).find((p) => (p as { id?: string })?.id === column)
    );
  }
  return (row as Record<string, unknown>)[column];
}

function readSize(cell: (field: keyof ColumnMapping) => unknown): Partial<BookSize> | undefined {
  const size = defined({
    width: readLength(cell('width')),
    height: readLength(cell('height')),
    thickness: readLength(cell('thickness')),
  });
  return Object.keys(size).length ? size : undefined;
}

function readDisplay(cell: unknown): BookDisplay | undefined {
  const text = readText(cell)?.toLowerCase();
  if (text && /cover|face|front/.test(text)) return 'cover';
  if (text && /spine/.test(text)) return 'spine';
  // An unticked box means "no preference", not "never".
  return readBoolean(cell) ? 'cover' : undefined;
}

function readBookText(cell: (field: keyof ColumnMapping) => unknown): BookText | undefined {
  const url = readUrl(cell('manifestUrl'));
  if (url) return { kind: 'manifest', url };
  const id = readGutenbergId(cell('gutenbergId'));
  return id ? { kind: 'gutenberg', id } : undefined;
}

function readGutenbergId(cell: unknown): string | undefined {
  const text = readText(cell);
  if (!text) return undefined;
  if (/:\/\/|gutenberg\./i.test(text))
    return /gutenberg\.\w+\/(?:ebooks|files|cache\/epub)\/(\d+)/i.exec(text)?.[1];
  const id = /^\s*(?:pg|#|ebook\s*#?)?\s*(\d+)(?:\.0+)?\s*$/i.exec(text)?.[1];
  return id && readNumber(id) ? id : undefined;
}

/** Leaves out what is undefined, so that a missing fact is a missing key. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}
