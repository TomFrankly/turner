import { element } from './dom.ts';

/** The title on a dark page, seen while the room is being lit; also where bad news is given. */
export class Frontispiece {
  readonly element = element('div', { class: 'frontispiece', role: 'status' });
  readonly #bar = element('div', { class: 'progress' });

  constructor(title?: string, author?: string) {
    this.setTitle(title, author);
  }

  setTitle(title?: string, author?: string): void {
    const lines = title ? [element('h1', {}, title), element('p', {}, author ?? '')] : [];
    this.element.replaceChildren(...lines, this.#bar);
  }

  /** Hides everything behind the page again, at once. */
  cover(title?: string, author?: string): void {
    this.setTitle(title, author);
    this.progress(0);
    this.element.setAttribute('role', 'status');
    delete this.element.dataset.gone;
  }

  /** `done` is a fraction, 0 to 1. */
  progress(done: number): void {
    this.#bar.style.setProperty('--done', String(done));
  }

  dismiss(): void {
    this.progress(1);
    this.element.dataset.gone = '';
    this.element.removeAttribute('role');
  }

  explain(heading: string, message: string, action?: { label: string; run(): void }): void {
    delete this.element.dataset.gone;
    this.element.setAttribute('role', 'alert');
    this.element.replaceChildren(
      element('h1', {}, heading),
      element('p', { class: 'message' }, message),
    );
    if (action) {
      const button = element('button', { type: 'button' }, action.label);
      button.addEventListener('click', action.run);
      this.element.append(element('p', {}, button));
    }
  }
}
