import { element } from './dom.ts';

/** Advice printed low on the screen until it has been taken once; then never again. */
export class Hints {
  readonly element = element('p', { class: 'hint', 'aria-live': 'polite' });
  readonly #storageKey: string;
  readonly #learned: Set<string>;
  #current: string | undefined;
  #timer = 0;

  constructor(storageKey: string) {
    this.#storageKey = storageKey;
    this.#learned = new Set(readList(storageKey));
  }

  /**
   * Shows `text` after a pause, unless the reader has already shown they know `skill`. With `forMs` it
   * leaves by itself.
   */
  offer(skill: string, text: string | (() => string), afterMs: number, forMs?: number): void {
    if (this.#learned.has(skill) || this.#current === skill) return;
    this.withdraw();
    this.#current = skill;
    this.#timer = window.setTimeout(() => {
      this.element.textContent = typeof text === 'string' ? text : text();
      this.element.dataset.shown = '';
      if (forMs) this.#timer = window.setTimeout(() => this.withdraw(), forMs);
    }, afterMs);
  }

  knows(skill: string): boolean {
    return this.#learned.has(skill);
  }

  learned(skill: string): void {
    if (this.#current === skill) this.withdraw();
    if (this.#learned.has(skill)) return;
    this.#learned.add(skill);
    try {
      localStorage.setItem(this.#storageKey, JSON.stringify([...this.#learned]));
    } catch {
      // Without storage the hint simply returns next time.
    }
  }

  withdraw(): void {
    clearTimeout(this.#timer);
    this.#current = undefined;
    delete this.element.dataset.shown;
  }
}

function readList(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}
