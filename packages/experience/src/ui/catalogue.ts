import type { Entry } from '../furniture.ts';
import { element } from './dom.ts';

/**
 * What can be chosen as a list, for those who cannot see the shelves or point at them. One stop for the Tab key,
 * however many entries there are; the arrow keys go from one to the next.
 */
export class Catalogue {
  readonly element = element('nav', { class: 'spoken' });
  readonly #list = element('ul');
  #buttons: HTMLButtonElement[] = [];
  #entries: readonly Entry[] = [];

  /** @param leave called when none of them is being considered any more */
  constructor(label: string, leave: () => void) {
    this.element.setAttribute('aria-label', label);
    this.element.append(this.#list);
    this.element.addEventListener('keydown', (event) => this.#onKey(event));
    this.element.addEventListener('contextmenu', (event) => this.#onMenu(event));
    this.element.addEventListener('focusin', () => {
      const at = this.#at;
      if (at >= 0) this.#mark(at);
      this.#entries[at]?.consider();
    });
    this.element.addEventListener('focusout', leave);
    this.#list.addEventListener('click', (event) => {
      const at = this.#buttons.indexOf((event.target as Element).closest('button')!);
      this.#entries[at]?.choose();
    });
  }

  /** The key for menus, or what a screen reader has in its place. */
  #onMenu(event: Event): void {
    if (this.#entries[this.#at]?.menu?.()) event.preventDefault();
  }

  /** @param elsewhere they are those of another place, and whoever was in the list begins it anew */
  setEntries(entries: readonly Entry[], elsewhere = false): void {
    const follow = elsewhere && this.#at >= 0;
    this.#entries = entries;
    this.#buttons = entries.map(({ label }) =>
      element('button', { type: 'button', tabindex: -1 }, label),
    );
    this.#list.replaceChildren(...this.#buttons.map((button) => element('li', {}, button)));
    this.#mark(0);
    if (follow) this.#buttons[0]?.focus({ preventScroll: true });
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
