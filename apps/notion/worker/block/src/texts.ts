import {
  isAtom,
  sameWords,
  type Book,
  type EditLedger,
  type Inline,
  type ShelfBook,
} from '@turner/core';
import bundled from 'virtual:bundled-books';
import { booksHost } from '../../src/config.ts';
import { RowFiles, type RowFile } from './row-files.ts';
import { bookFiles, UNTITLED, wordsIn } from './rows.ts';

/** Texts kept, for a reader who goes back and forth; a long novel takes some 10 MB. */
const KEPT = 3;

/**
 * Finds the words of a book: those of its page, or, for a page without any, those of the Project Gutenberg book it names.
 * Project Gutenberg itself refuses requests from other sites, so its books come from the block or from `booksHost`.
 */
export class Texts {
  readonly pages = new RowFiles(bookFiles);
  /** The files of the pages opened, as they were then: a reader may still be in a text that has since been replaced. */
  readonly #opened = new Map<string, RowFile[]>();
  /** The last few books read, by the name or address of the file. A page that changes gets a file of another name. */
  readonly #cache = new Map<string, Promise<Book>>();

  has(book: ShelfBook): boolean {
    return this.pages.known(book.id) !== undefined || gutenbergUrl(book) !== undefined;
  }

  /** Length of a page's own text, pictures included, in words of a novel. */
  wordCount(id: string): number | undefined {
    return wordsIn(this.pages.known(id)?.name);
  }

  async load(book: ShelfBook): Promise<Book> {
    const url = gutenbergUrl(book);
    const own = this.pages.known(book.id);
    // A page with nothing on it has a text too, to write in.
    const file = url && wordsIn(own?.name) === 0 ? undefined : own;
    const key = file?.name ?? url;
    if (!key) throw new Error(`“${book.title}” has no text`);
    this.#opened.set(book.id, this.pages.all(book.id));
    let text = this.#cache.get(key);
    if (!text) {
      text = file ? this.#page(book.id) : download(url!).then((response) => response.json());
      this.#cache.set(key, text);
      text.catch(() => this.#cache.delete(key));
      if (this.#cache.size > KEPT) this.#cache.delete(this.#cache.keys().next().value!);
    }
    const { meta, sections, edits, writing } = await text;
    if (!file) return { meta, sections };
    const title = writing?.title && titleNow(writing.title, meta.title, book.title);
    return {
      // The row may have been renamed since its text was published.
      meta: { ...meta, title: book.title, author: book.author, year: book.year },
      sections,
      ...(edits && { edits }),
      ...(writing && { writing: { ...(title && { title }) } }),
    };
  }

  /** Which edits are in a page's text as it is attached now. */
  async ledger({ name, url }: RowFile): Promise<EditLedger> {
    const none = { done: {}, made: {} };
    if (!name?.endsWith('-edited.json')) return none;
    const known = this.#cache.get(name);
    const book = known ? await known : ((await (await download(url)).json()) as Book);
    return book.edits ?? none;
  }

  /** An image of a page's text, by the `src` in its block. Rejects when the page no longer has it. */
  async image(id: string, src: string): Promise<Blob> {
    const former = this.#opened.get(id)?.find((file) => file.name === src);
    // The address of a file taken off the page goes on working until it expires.
    const response =
      former && !this.pages.known(id, src) ? download(former.url) : this.#file(id, src);
    return (await response).blob();
  }

  async #page(id: string): Promise<Book> {
    const text = await (await this.#file(id)).text();
    return JSON.parse(text, (_, value) => {
      // Without its dimensions the typesetter has to load an image first. It then finds this one missing, and sets the
      // caption in its place.
      if (value?.type !== 'image' || this.pages.known(id, value.src)) return value;
      const { width: _width, height: _height, ...image } = value;
      return image;
    }) as Book;
  }

  /** Fetches a file of the page, and once more from a new address if that fails. */
  async #file(id: string, name?: string): Promise<Response> {
    const file = await this.pages.resolve(id, undefined, name);
    if (!file) throw new Error(`${name ? 'This image' : 'The text of this page'} is not available`);
    try {
      return await download(file.url);
    } catch (error) {
      const renewed = await this.pages.resolve(id, file.url, name);
      if (!renewed) throw error;
      return download(renewed.url);
    }
  }
}

/**
 * The title to write in: that of the text, or the new one if the row has been renamed since, as an edit has to be based on
 * what the page says. The row has it in plain words only.
 */
function titleNow(published: Inline[], words: string, now: string): Inline[] | undefined {
  if (sameWords([{ text: words }], [{ text: now }])) return published;
  // Dates and names of pages read differently in a row, so the two cannot be compared. The Worker does it before it writes.
  if (published.some(isAtom)) return published;
  // This may also be a title that is hidden.
  return now === UNTITLED ? undefined : [{ text: now }];
}

function gutenbergUrl(book: ShelfBook): string | undefined {
  if (book.text?.kind !== 'gutenberg') return undefined;
  const { id } = book.text;
  const path = bundled[id];
  if (path) return new URL(path, document.baseURI).href;
  return booksHost ? `${booksHost}/gutenberg/${id}/book.json` : undefined;
}

async function download(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The book could not be fetched (${response.status})`);
  return response;
}
