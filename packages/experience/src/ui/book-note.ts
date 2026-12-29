import type { Wording } from '../wording.ts';
import { button } from './controls.ts';
import { element } from './dom.ts';

/** What there is to say about the book in hand, and the ways from it: to the shelf, and to its page elsewhere. */
export class BookNote {
  readonly element = element('div', { class: 'in-hand' });
  readonly #back: HTMLButtonElement;
  readonly #write = button('Write', 'Write in this book (W)');
  readonly #note = element('p', { class: 'note', role: 'status' });

  constructor(
    { label, title }: Wording['back'],
    back: () => void,
    write: () => void,
    page?: { label: string; open(): void },
  ) {
    this.#back = button(label, title);
    this.#back.className = 'back';
    this.#back.addEventListener('click', back);
    this.#write.className = 'write';
    this.#write.addEventListener('click', write);
    this.writable = false;
    const more = element('div', { class: 'more' }, this.#write);
    if (page) {
      const label = element('span', {}, page.label);
      const open = element('button', { type: 'button', class: 'page', title: page.label }, label);
      open.addEventListener('click', page.open);
      more.append(open);
    }
    this.element.append(this.#back, more, this.#note);
    this.element.inert = true;
  }

  /** Whether to offer writing in the book. */
  set writable(writable: boolean) {
    this.#write.hidden = !writable;
  }

  show(): void {
    this.element.dataset.shown = '';
    this.element.inert = false;
  }

  hide(): void {
    delete this.element.dataset.shown;
    this.element.inert = true;
    this.writable = false;
    this.say('');
  }

  say(text: string, link?: HTMLElement): void {
    this.#note.toggleAttribute('data-shown', text !== '');
    if (text) this.#note.replaceChildren(text, ...(link ? [' ', link] : []));
  }
}
