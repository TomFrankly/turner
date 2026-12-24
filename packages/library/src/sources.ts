import type { LibrarySource, ShelfBook } from '@turner/core';
import { columnsOf, guessMapping } from './guess-mapping.ts';
import {
  readRows,
  type ColumnMapping,
  type ReadResult,
  type Row,
  type SkippedRow,
} from './rows.ts';

export interface SourceOptions {
  /** Told about the rows left out, if there are any. */
  onSkipped?: (skipped: SkippedRow[]) => void;
}

export interface RowsOptions extends SourceOptions {
  /** Guessed from the column names if left out. */
  mapping?: ColumnMapping;
}

/**
 * A library in a JSON file: an array of `ShelfBook`, or an object with such an array under `books`. Addresses in it
 * are relative to the file.
 */
export function jsonSource(url: string, options: SourceOptions = {}): LibrarySource {
  return {
    async load() {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
      const { books, skipped } = parseLibrary(await response.json(), response.url || url);
      if (skipped.length) options.onSkipped?.(skipped);
      return books;
    },
  };
}

/** Reads the contents of a library file, leaving out entries that are not books. */
export function parseLibrary(data: unknown, baseUrl?: string): ReadResult {
  const list = Array.isArray(data) ? data : (data as { books?: unknown } | null)?.books;
  if (!Array.isArray(list))
    throw new Error('A library is an array of books, or has one under "books"');

  const resolve = (address: string | undefined): string | undefined =>
    address && baseUrl && URL.canParse(address, baseUrl) ? new URL(address, baseUrl).href : address;
  const flat = list.map((entry: Partial<ShelfBook> | null) =>
    typeof entry === 'object' && entry !== null
      ? {
          ...entry,
          ...entry.size,
          coverUrl: resolve(entry.coverUrl),
          url: resolve(entry.url),
          manifestUrl: entry.text?.kind === 'manifest' ? resolve(entry.text.url) : undefined,
          gutenbergId: entry.text?.kind === 'gutenberg' ? entry.text.id : undefined,
        }
      : entry,
  );
  return readRows(flat as Row[], OWN_NAMES);
}

/** The mapping under which a `ShelfBook`, laid flat, describes itself. */
const OWN_NAMES: ColumnMapping = Object.fromEntries(
  (
    [
      'title',
      'id',
      'author',
      'year',
      'language',
      'pageCount',
      'wordCount',
      'category',
      'coverUrl',
      'color',
      'display',
      'width',
      'height',
      'thickness',
      'gutenbergId',
      'manifestUrl',
      'url',
    ] satisfies (keyof ColumnMapping)[]
  ).map((name) => [name, name]),
) as unknown as ColumnMapping;

/** A library in any table that can be read as rows: a CSV file, a REST API, a Notion query. */
export function rowsSource(
  read: () => Iterable<Row> | Promise<Iterable<Row>>,
  options: RowsOptions = {},
): LibrarySource {
  return {
    async load() {
      const rows = [...(await read())];
      if (!rows.length) return [];
      const mapping = options.mapping ?? guessMapping(columnsOf(rows));
      if (!mapping)
        throw new Error('No column looks like a title; name the columns with `mapping`');
      const { books, skipped } = readRows(rows, mapping);
      if (skipped.length) options.onSkipped?.(skipped);
      return books;
    },
  };
}

/** What sql.js returns from `exec`: one entry for each statement that yields rows. */
export interface SqlJsResult {
  columns: string[];
  values: unknown[][];
}

export interface SqliteOptions extends RowsOptions {
  /** Runs a query. The library brings no database of its own. */
  query: (sql: string) => QueryResult | Promise<QueryResult>;
  /** Table or view that holds the books. */
  table?: string;
  /** Used in place of `table`. */
  sql?: string;
}

type QueryResult = Row[] | SqlJsResult[];

/**
 * Books from SQLite, through whichever driver the caller has:
 *
 * ```ts
 * // sql.js, in the browser
 * const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
 * sqliteSource({ query: (sql) => db.exec(sql), table: 'books' });
 *
 * // better-sqlite3, in Node
 * sqliteSource({ query: (sql) => db.prepare(sql).all(), table: 'books' });
 * ```
 */
export function sqliteSource({ query, table, sql, ...options }: SqliteOptions): LibrarySource {
  const statement = sql ?? (table && `SELECT * FROM "${table.replaceAll('"', '""')}"`);
  if (!statement) throw new Error('A SQLite source needs a `table` or `sql`');
  return rowsSource(async () => (await query(statement)).flatMap(toRows), options);
}

function toRows(entry: Row | SqlJsResult): Row[] {
  const { columns, values } = entry as Partial<SqlJsResult>;
  if (!Array.isArray(columns) || !Array.isArray(values)) return [entry];
  return values.map((line) => Object.fromEntries(columns.map((name, i) => [name, line[i]])));
}
