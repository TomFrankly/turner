import type { Row, ColumnMapping } from './rows.ts';

/** Names in use for each fact, most telling first, in lower case without punctuation. */
const NAMES: Record<keyof ColumnMapping, string[]> = {
  title: ['title', 'book title', 'book', 'book name', 'name', 'work'],
  author: ['author', 'authors', 'author name', 'writer', 'written by', 'creator', 'by'],
  year: [
    'year',
    'publication year',
    'year published',
    'original publication year',
    'first published',
    'published',
    'publication date',
    'date published',
    'pub date',
    'pubdate',
    'release date',
  ],
  date: ['date', 'day', 'entry date', 'meeting date', 'date written', 'written on'],
  language: ['language', 'lang'],
  pageCount: [
    'page count',
    'pages',
    'number of pages',
    'num pages',
    'total pages',
    'length',
    'extent',
  ],
  wordCount: ['word count', 'words', 'number of words', 'num words', 'total words'],
  category: [
    'category',
    'genre',
    'genres',
    'categories',
    'subject',
    'subjects',
    'topic',
    'series',
    'shelf',
    'collection',
    'tags',
    'type',
  ],
  coverUrl: [
    'cover url',
    'cover',
    'cover image',
    'image',
    'image url',
    'cover art',
    'thumbnail',
    'artwork',
  ],
  icon: ['icon', 'emoji'],
  color: ['color', 'colour', 'spine color', 'spine colour', 'cloth', 'cloth color', 'cloth colour'],
  display: ['display', 'face out', 'cover out', 'featured', 'orientation'],
  width: ['width', 'width cm', 'trim width'],
  height: ['height', 'height cm', 'trim height'],
  thickness: ['thickness', 'thickness cm', 'spine width', 'depth'],
  gutenbergId: [
    'gutenberg id',
    'gutenberg',
    'project gutenberg id',
    'project gutenberg',
    'gutenberg url',
    'pg id',
    'pgid',
    'etext',
    'ebook id',
  ],
  manifestUrl: ['manifest url', 'manifest'],
  id: ['id', 'book id', 'uuid', 'isbn13', 'isbn 13', 'isbn', 'key', 'slug'],
  url: ['url', 'link', 'web page', 'website', 'goodreads'],
};

const FIELDS = Object.keys(NAMES) as (keyof ColumnMapping)[];

/** "coverUrl", "cover_url" and "Cover URL" all become "cover url". */
const normalise = (name: string): string =>
  name
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();

/**
 * Guesses which column holds what from the columns' names. Exact names win over names that only contain a known
 * one ("Original author"). Returns undefined if nothing looks like a title. `titleColumn` names it where the
 * source knows, as Notion does: every data source has one property of type `title`.
 */
export function guessMapping(
  columns: Iterable<string>,
  titleColumn?: string,
): ColumnMapping | undefined {
  const free = new Map([...columns].map((column) => [column, normalise(column)]));
  const mapping: Partial<ColumnMapping> = {};
  const assign = (field: keyof ColumnMapping, column: string) => {
    mapping[field] = column;
    free.delete(column);
  };
  if (titleColumn !== undefined) assign('title', titleColumn);

  const pass = (matches: (column: string, name: string) => boolean) => {
    for (const field of FIELDS) {
      if (mapping[field] !== undefined) continue;
      for (const name of NAMES[field]) {
        const found = [...free].find(([, column]) => matches(column, name));
        if (!found) continue;
        assign(field, found[0]);
        break;
      }
    }
  };
  pass((column, name) => column === name);
  // Short and general words say too little when they are only part of a name.
  const vague = new Set([
    'by',
    'id',
    'key',
    'type',
    'name',
    'work',
    'length',
    'shelf',
    'url',
    'link',
    'book',
  ]);
  vague.add('image').add('published').add('depth').add('words').add('date').add('day').add('icon');
  pass((column, name) => !vague.has(name) && ` ${column} `.includes(` ${name} `));

  return mapping.title === undefined ? undefined : (mapping as ColumnMapping);
}

/** The columns found in the first rows of a table of plain records. */
export function columnsOf(rows: Iterable<Row>, sample = 50): string[] {
  const columns = new Set<string>();
  let seen = 0;
  for (const row of rows) {
    const { properties } = row as { properties?: object };
    for (const column of Object.keys(properties ?? row)) columns.add(column);
    if (++seen === sample) break;
  }
  return [...columns];
}
