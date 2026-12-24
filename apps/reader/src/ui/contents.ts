import type { TocEntry } from '@turner/core';
import { headingOf } from '../layout/folios.ts';
import { element } from './dom.ts';

export class Contents {
  readonly element = element('nav', {
    class: 'contents',
    id: 'contents',
    'aria-label': 'Contents',
    inert: true,
  });
  readonly #list = element('ol');
  readonly #buttons = new Map<string, HTMLButtonElement>();
  #returnFocus: HTMLElement | null = null;

  constructor(readonly onchoose: (entry: TocEntry) => void) {
    this.element.append(element('h2', {}, 'Contents'), this.#list);
  }

  setEntries(entries: readonly TocEntry[]): void {
    this.#buttons.clear();
    this.#list.replaceChildren(
      ...entries.map((entry) => {
        const button = element(
          'button',
          {
            type: 'button',
            'aria-label': `${headingOf(entry)}${entry.folio ? `, page ${entry.folio}` : ''}`,
          },
          element('span', {}, entry.label),
          element('span', { class: 'folio' }, entry.folio ?? ''),
        );
        button.addEventListener('click', () => this.onchoose(entry));
        this.#buttons.set(entry.sectionId, button);
        return element('li', { 'data-depth': entry.depth }, button);
      }),
    );
  }

  setCurrent(sectionId: string | undefined): void {
    for (const [id, button] of this.#buttons) {
      if (id === sectionId) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    }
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
      const target =
        this.element.querySelector<HTMLElement>('[aria-current]') ??
        this.#list.querySelector('button');
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
    } else {
      this.#returnFocus?.focus({ preventScroll: true });
    }
  }
}
