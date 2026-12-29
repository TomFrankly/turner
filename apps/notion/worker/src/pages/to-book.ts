import type { PageObjectResponse } from '@notionhq/client';
import { estimateLength, isOwnContent, notionToBook } from '../generated/notes.ts';
import type { BookImage, PageImage } from './images.ts';
import type { BlockTree } from './read-blocks.ts';

/** What the Worker needs to know of the book model; the rest passes through. A test compares it with `@turner/core`. */
export interface Book {
  meta: { title: string; author: string; language: string };
  sections: { id: string; title?: string; blocks: { type: string }[] }[];
  edits?: EditLedger;
  /** Given if readers can change more than texts, with the title if that is one of these. */
  writing?: object;
}

/** Which edits of readers are in a book: the last batch of each client, and the IDs of the blocks they added. */
export interface EditLedger {
  done: Record<string, number>;
  made: Record<string, string>;
}

type Title = Extract<PageObjectResponse['properties'][string], { type: 'title' }>;

/** The Worker may read more than the readers of a page can, so what belongs to other pages stays out. */
const options = { ownContentOnly: true };

/**
 * @param images copies of the page's images, by the ID of the block. Of other images only the captions are kept.
 * @param editable whether the book names the blocks it is from, so that readers can change them
 * @param isCommented whether there are comments that a block would lose if it was made again
 */
export function toBook(
  blocks: BlockTree[],
  title?: Title,
  images: ReadonlyMap<string, BookImage> = new Map(),
  editable = false,
  isCommented: (id: string) => boolean = () => false,
): Book {
  const page = title && { properties: { title } };
  const imageSource = (_: string, { id }: { id?: string }) => images.get(id ?? '') ?? null;
  const all = { ...options, editable, isCommented, imageSource };
  return notionToBook({ page, blocks }, {}, all) as Book;
}

/** The images that were uploaded to the page and would be in its book, in order. */
export function uploadedImages(blocks: BlockTree[]): PageImage[] {
  // Reading a novel takes a second or two, and few have pictures.
  if (!blocks.some(hasImage)) return [];
  const images: PageImage[] = [];
  const imageSource = (url: string, block: BlockTree) => {
    if (block.type === 'image' && block.image.type === 'file') images.push({ id: block.id, url });
    return null;
  };
  notionToBook({ blocks }, {}, { ...options, imageSource });
  return images;
}

const hasImage = ({ type, children }: BlockTree): boolean =>
  type === 'image' || children.some(hasImage);

export const isEmpty = (book: Book): boolean =>
  book.sections.every(({ title, blocks }) => !title && blocks.length === 0);

/** How long the book is, as the number of words in a novel of the same length: pictures and lists take up space too. */
export function bookLength(blocks: BlockTree[]): number {
  return (estimateLength(blocks, options) as { proseWords: number }).proseWords;
}

/** Whether everyone who can see the page can see what is inside this block. */
export const belongsToPage = (block: { type: string }): boolean => isOwnContent(block) as boolean;
