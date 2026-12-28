import type { ShelfBook } from '@turner/core';
import type { Wording } from '../wording.ts';
import { element } from './dom.ts';

export interface FinderHandlers {
  search(query: string): ShelfBook[];
  /** A book has been pointed out, but not chosen; null when the search is given up. */
  consider(book: ShelfBook | null): void;
  choose(book: ShelfBook): void;
}

/** Finds a book as its title or author is typed. */
export class Finder {
  readonly element = element('div', { class: 'finder' });
  readonly #input = element('input', {
    type: 'text',
    role: 'combobox',
    'aria-expanded': 'false',
    'aria-controls': 'found',
    'aria-autocomplete': 'list',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'go',
  });
  readonly #list = element('ul', { id: 'found', role: 'listbox' });
  readonly #handlers: FinderHandlers;
  readonly #none: string;
  #books: ShelfBook[] = [];
  #at = 0;

  constructor(handlers: FinderHandlers, { label, placeholder, found, none }: Wording['find']) {
    this.#handlers = handlers;
    this.#none = none;
    this.#input.placeholder = placeholder;
    this.#input.setAttribute('aria-label', label);
    this.#list.setAttribute('aria-label', found);
    this.element.append(this.#list, this.#input);
    this.#list.hidden = true;
    this.#input.addEventListener('input', () => this.#search());
    this.#input.addEventListener('keydown', (event) => this.#onKey(event));
    this.#input.addEventListener('blur', () => this.#show([]));
    this.#input.addEventListener('focus', () => this.#search());
    // Before the input loses focus, and the list with it.
    this.#list.addEventListener('pointerdown', (event) => event.preventDefault());
    this.#list.addEventListener('click', (event) => {
      const row = (event.target as Element).closest('li');
      const book = row && this.#books[[...this.#list.children].indexOf(row)];
      if (book) this.#choose(book);
    });
  }

  /** Begins a search with a letter typed elsewhere. */
  begin(letter: string): void {
    this.#input.value = letter;
    this.#input.focus({ preventScroll: true });
  }

  clear(): void {
    this.#input.value = '';
    this.#show([]);
  }

  #search(): void {
    const query = this.#input.value;
    this.#show(this.#handlers.search(query), query.trim() !== '');
    if (this.#books[0]) this.#handlers.consider(this.#books[0]);
  }

  #show(books: ShelfBook[], asked = false): void {
    this.#books = books;
    this.#at = 0;
    const rows = books.map((book, i) =>
      element(
        'li',
        { role: 'option', id: `found-${i}` },
        element('span', {}, book.title),
        ...(book.author ? [element('span', { class: 'author' }, book.author)] : []),
      ),
    );
    this.#list.replaceChildren(
      ...(asked && !rows.length
        ? [element('li', { class: 'none', role: 'option', 'aria-disabled': 'true' }, this.#none)]
        : rows),
    );
    this.#list.hidden = !this.#list.children.length;
    this.#input.setAttribute('aria-expanded', String(rows.length > 0));
    this.#mark();
  }

  #mark(): void {
    [...this.#list.children].forEach((row, i) =>
      row.setAttribute('aria-selected', String(i === this.#at && this.#books.length > 0)),
    );
    if (this.#books.length) this.#input.setAttribute('aria-activedescendant', `found-${this.#at}`);
    else this.#input.removeAttribute('aria-activedescendant');
  }

  #choose(book: ShelfBook): void {
    this.clear();
    this.#input.blur();
    this.#handlers.choose(book);
  }

  #onKey(event: KeyboardEvent): void {
    // The shelves have their own use for these keys.
    event.stopPropagation();
    const { length } = this.#books;
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by && length) {
      event.preventDefault();
      this.#at = (this.#at + by + length) % length;
      this.#mark();
      this.#handlers.consider(this.#books[this.#at]!);
    } else if (event.key === 'Enter' && length) {
      event.preventDefault();
      this.#choose(this.#books[this.#at]!);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.clear();
      this.#handlers.consider(null);
      this.#input.blur();
    }
  }
}
