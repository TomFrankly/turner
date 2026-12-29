import { button } from './controls.ts';
import { element } from './dom.ts';

/** Which drawer and folder the reader has gone into, and the way out of it. */
export class Whereabouts {
  readonly element = element('div', { class: 'whereabouts' });
  readonly #back: HTMLButtonElement;
  readonly #name = element('p', { role: 'status' });

  constructor(back: () => void) {
    this.#back = button('Back', 'One step back (Esc)');
    this.#back.className = 'back';
    this.#back.addEventListener('click', back);
    this.element.append(this.#back, this.#name);
    this.show([]);
  }

  /** @param within names of the parts that the reader is in, from the outermost */
  show(within: readonly string[]): void {
    this.element.toggleAttribute('data-shown', within.length > 0);
    this.#back.inert = within.length === 0;
    this.#name.replaceChildren(...within.map((name) => element('span', { title: name }, name)));
  }
}
