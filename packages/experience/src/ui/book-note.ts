import { button } from './controls.ts';
import { element } from './dom.ts';

/** What there is to say about the book in hand, and the way back to the shelf. */
export class BookNote {
  readonly element = element('div', { class: 'in-hand' });
  readonly #back = button('To the shelf', 'Put the book back (Esc)');
  readonly #note = element('p', { class: 'note', role: 'status' });

  constructor(back: () => void) {
    this.#back.className = 'back';
    this.#back.addEventListener('click', back);
    this.element.append(this.#back, this.#note);
    this.element.inert = true;
  }

  show(): void {
    this.element.dataset.shown = '';
    this.element.inert = false;
  }

  hide(): void {
    delete this.element.dataset.shown;
    this.element.inert = true;
    this.say('');
  }

  say(text: string, link?: HTMLElement): void {
    this.#note.toggleAttribute('data-shown', text !== '');
    if (text) this.#note.replaceChildren(text, ...(link ? [' ', link] : []));
  }
}
