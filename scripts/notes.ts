import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Book, ShelfBook } from '@turner/core';
import {
  estimateLength,
  markdownToBlocks,
  markdownToBook,
  notionToBook,
  readFrontMatter,
  readPage,
  type DropListener,
  type NotionSource,
} from '../packages/notes/src/index.ts';

export const NOTES = resolve(import.meta.dirname, '../notes');
/** Notes under tags, which are listed in `tags.json`. */
export const FILED_NOTES = resolve(import.meta.dirname, '../packages/notes/fixtures/cabinet');

/** A note as it stands on the shelf, and as a book. Addresses are relative to its directory. */
export interface Note {
  entry: ShelfBook;
  book: Book;
  /** Titles of the tags in its front matter. */
  tags: string[];
}

/** Makes books of the notes in a directory: Markdown with front matter, and Notion pages as `.notion.json`. */
export async function readNotes(onDrop?: DropListener, directory = NOTES): Promise<Note[]> {
  const files = (await readdir(directory))
    .filter((name) => /\.(md|notion\.json)$/.test(name))
    .sort();
  return Promise.all(
    files.map(async (name) => {
      const source = await readFile(join(directory, name), 'utf8');
      return makeNote(name.replace(/\.(md|notion\.json)$/, ''), source, onDrop);
    }),
  );
}

function makeNote(id: string, source: string, onDrop: DropListener = () => {}): Note {
  const page = source.startsWith('{') ? (JSON.parse(source) as NotionSource) : undefined;
  const details = page ? readPage(page.page ?? {}) : readFrontMatter(source);
  const book = page ? notionToBook(page, {}, { onDrop }) : markdownToBook(source, {}, { onDrop });
  const blocks = page ? page.blocks : markdownToBlocks(source);
  const { category, date, cover, icon } = details;
  // Notes have not been published, so their title pages say nothing of when.
  const { year, ...meta } = book.meta;
  const { title, author, language } = meta;
  return {
    entry: {
      id,
      title,
      author,
      ...(year && { year }),
      language,
      wordCount: estimateLength(blocks).proseWords,
      ...(category && { category }),
      ...(cover && { coverUrl: cover.url }),
      ...(icon && { icon: { emoji: icon } }),
      ...(date && { date }),
    },
    book: { ...book, meta },
    tags: (/^tags: \[(.*)\]$/m.exec(source)?.[1] ?? '').split(/, */).filter(Boolean),
  };
}
