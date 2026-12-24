import { element } from './dom.ts';

/** A small sheet of settings over the lower right of the picture. */
export class Panel {
  readonly element: HTMLElement;
  #returnFocus: HTMLElement | null = null;

  constructor(id: string, heading: string) {
    this.element = element('section', { class: 'panel', id, 'aria-label': heading, inert: true });
    this.element.append(element('h2', {}, heading));
  }

  get open(): boolean {
    return 'open' in this.element.dataset;
  }

  set open(open: boolean) {
    if (open === this.open) return;
    this.element.toggleAttribute('data-open', open);
    this.element.inert = !open;
    if (open) {
      this.#returnFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.element.querySelector<HTMLElement>('button:not([aria-disabled="true"])')?.focus();
    } else {
      this.#returnFocus?.focus({ preventScroll: true });
    }
  }
}
