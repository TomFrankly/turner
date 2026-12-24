import type { PageObjectResponse } from '@notionhq/client';
import { estimateLength, isOwnContent, notionToBook } from '../generated/notes.ts';
import type { BlockTree } from './read-blocks.ts';

/** What the Worker needs to know of the book model; the rest passes through. A test compares it with `@turner/core`. */
export interface Book {
  meta: { title: string; author: string; language: string };
  sections: { id: string; title?: string; blocks: { type: string }[] }[];
}

type Title = Extract<PageObjectResponse['properties'][string], { type: 'title' }>;

/**
 * The Worker may read more than the readers of a page can, so text that belongs to other pages stays out. Images do too,
 * as their addresses would expire inside the book; captions are kept.
 */
const options = { ownContentOnly: true, imageSource: () => null };

export function toBook(blocks: BlockTree[], title?: Title): Book {
  const page = title && { properties: { title } };
  return notionToBook({ page, blocks }, {}, options) as Book;
}

export const isEmpty = (book: Book): boolean =>
  book.sections.every(({ title, blocks }) => !title && blocks.length === 0);

export function countWords(blocks: BlockTree[]): number {
  return (estimateLength(blocks, options) as { words: number }).words;
}

/** Whether everyone who can see the page can see what is inside this block. */
export const belongsToPage = (block: { type: string }): boolean => isOwnContent(block) as boolean;
