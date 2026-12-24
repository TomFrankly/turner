import type { Collection } from './collections.ts';

/** The names of the collections above the shelves, one of which is on them. */
export class Chooser {
  readonly element = document.createElement('nav');
  readonly #buttons = new Map<Collection, HTMLButtonElement>();

  constructor(collections: readonly Collection[], choose: (collection: Collection) => void) {
    this.element.className = 'collections';
    this.element.setAttribute('aria-label', 'Collections');
    for (const collection of collections) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = collection.title;
      button.addEventListener('click', () => choose(collection));
      this.#buttons.set(collection, button);
      this.element.append(button);
    }
  }

  show(chosen: Collection): void {
    for (const [collection, button] of this.#buttons)
      button.setAttribute('aria-pressed', String(collection === chosen));
  }

  /** Out of the way while a book is in the reader's hands. */
  set hidden(hidden: boolean) {
    this.element.inert = hidden;
  }
}
