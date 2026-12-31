import type { Wording } from '../wording.ts';
import { button } from './controls.ts';
import { element } from './dom.ts';

/** What there is to say about the book in hand, and the ways from it: to the shelf, and to its page elsewhere. */
export class BookNote {
  readonly element = element('div', { class: 'in-hand' });
  readonly #back: HTMLButtonElement;
  readonly #note = element('p', { class: 'note', role: 'status' });

  constructor(
    { label, title }: Wording['back'],
    back: () => void,
    page?: { label: string; open(): void },
  ) {
    this.#back = button(label, title);
    this.#back.className = 'back';
    this.#back.addEventListener('click', back);
    this.element.append(this.#back);
    if (page) {
      const label = element('span', {}, page.label);
      const open = element('button', { type: 'button', class: 'page', title: page.label }, label);
      open.addEventListener('click', page.open);
      this.element.append(element('div', { class: 'more' }, open));
    }
    this.element.append(this.#note);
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
