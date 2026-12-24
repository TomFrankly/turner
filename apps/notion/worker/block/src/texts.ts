import type { Book, ShelfBook } from '@turner/core';
import bundled from 'virtual:bundled-books';
import { booksHost } from '../../src/config.ts';
import { RowFiles } from './row-files.ts';
import { textFile, wordsIn } from './rows.ts';

/**
 * Finds the words of a book: those of its page, or, for a page without any, those of the Project Gutenberg book it names.
 * Project Gutenberg itself refuses requests from other sites, so its books come from the block or from `booksHost`.
 */
export class Texts {
  readonly pages = new RowFiles(textFile);
  /** The last few books read, by the name or address of the file. A page that changes gets a file of another name. */
  readonly #cache = new Map<string, Promise<Book>>();

  has(book: ShelfBook): boolean {
    return this.pages.known(book.id) !== undefined || gutenbergUrl(book) !== undefined;
  }

  /** Length of a page's own text. */
  wordCount(id: string): number | undefined {
    return wordsIn(this.pages.known(id)?.name);
  }

  async load(book: ShelfBook): Promise<Book> {
    const file = this.pages.known(book.id);
    const url = gutenbergUrl(book);
    const key = file?.name ?? url;
    if (!key) throw new Error(`“${book.title}” has no text`);
    let text = this.#cache.get(key);
    if (!text) {
      text = file ? this.#page(book.id) : fetchBook(url!);
      this.#cache.set(key, text);
      text.catch(() => this.#cache.delete(key));
      if (this.#cache.size > 8) this.#cache.delete(this.#cache.keys().next().value!);
    }
    const { meta, sections } = await text;
    if (!file) return { meta, sections };
    // The row may have been renamed since its text was published.
    return { meta: { ...meta, title: book.title, author: book.author, year: book.year }, sections };
  }

  async #page(id: string): Promise<Book> {
    const file = await this.pages.resolve(id);
    if (!file) throw new Error('The text of this page is not available');
    try {
      return await fetchBook(file.url);
    } catch (error) {
      const renewed = await this.pages.resolve(id, file.url);
      if (!renewed) throw error;
      return fetchBook(renewed.url);
    }
  }
}

function gutenbergUrl(book: ShelfBook): string | undefined {
  if (book.text?.kind !== 'gutenberg') return undefined;
  const { id } = book.text;
  const path = bundled[id];
  if (path) return new URL(path, document.baseURI).href;
  return booksHost ? `${booksHost}/gutenberg/${id}/book.json` : undefined;
}

async function fetchBook(url: string): Promise<Book> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The text could not be fetched (${response.status})`);
  return (await response.json()) as Book;
}
