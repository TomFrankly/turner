import type { ShelfBook } from '@turner/core';
import { element } from './dom.ts';

/**
 * The books as a list, for those who cannot see the shelves or point at them. One stop for the Tab key,
 * however many books there are; the arrow keys go from one to the next.
 */
export class Catalogue {
  readonly element = element('nav', { class: 'spoken' });
  readonly #list = element('ul');
  #buttons: HTMLButtonElement[] = [];
  #books: readonly ShelfBook[] = [];

  constructor(
    private readonly handlers: {
      canRead(book: ShelfBook): boolean;
      consider(book: ShelfBook | null): void;
      choose(book: ShelfBook): void;
    },
    label: string,
  ) {
    this.element.setAttribute('aria-label', label);
    this.element.append(this.#list);
    this.element.addEventListener('keydown', (event) => this.#onKey(event));
    this.element.addEventListener('focusin', () => {
      const at = this.#at;
      if (at >= 0) this.#mark(at);
      if (this.#books[at]) handlers.consider(this.#books[at]);
    });
    this.element.addEventListener('focusout', () => handlers.consider(null));
    this.#list.addEventListener('click', (event) => {
      const at = this.#buttons.indexOf((event.target as Element).closest('button')!);
      if (this.#books[at]) handlers.choose(this.#books[at]);
    });
  }

  /** In the order in which they stand. */
  setBooks(books: readonly ShelfBook[]): void {
    this.#books = books;
    this.#buttons = books.map((book) =>
      element(
        'button',
        { type: 'button', tabindex: -1 },
        `${book.title}${book.author && `, by ${book.author}`}${this.handlers.canRead(book) ? '' : ' (cover only)'}`,
      ),
    );
    this.#list.replaceChildren(...this.#buttons.map((button) => element('li', {}, button)));
    this.#mark(0);
  }

  get #at(): number {
    return this.#buttons.indexOf(document.activeElement as HTMLButtonElement);
  }

  #mark(at: number): void {
    this.#list.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
    this.#buttons[at]?.setAttribute('tabindex', '0');
  }

  #onKey(event: KeyboardEvent): void {
    const last = this.#buttons.length - 1;
    const at = this.#at;
    const to = {
      ArrowRight: at + 1,
      ArrowDown: at + 1,
      ArrowLeft: at - 1,
      ArrowUp: at - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    this.#buttons[Math.min(last, Math.max(0, to))]?.focus({ preventScroll: true });
  }
}
