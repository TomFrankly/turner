import type { Draft } from './draft.ts';

/** Changes of one group that follow each other within this time are undone together, ms. */
const PAUSE = 1000;
/** Typing without a pause is undone in stretches of about this many changes. */
const STRETCH = 40;

/** Remembers drafts to go back to. */
export class History {
  readonly #past: Draft[] = [];
  readonly #future: Draft[] = [];
  #group: string | null = null;
  #time = 0;
  #length = 0;

  /** Before a draft is left for a changed one. Changes with the same `group` in a row become one step. */
  record(before: Draft, group: string | null, time: number, atWordStart = false): void {
    const longEnough = this.#length >= STRETCH && atWordStart;
    const goesOn = group && group === this.#group && time - this.#time < PAUSE && !longEnough;
    if (!goesOn) {
      this.#past.push(before);
      this.#length = 0;
    }
    this.#length++;
    this.#group = group;
    this.#time = time;
    this.#future.length = 0;
  }

  /** The next change begins a step of its own, as after the caret has been moved. */
  separate(): void {
    this.#group = null;
  }

  get canUndo(): boolean {
    return this.#past.length > 0;
  }

  get canRedo(): boolean {
    return this.#future.length > 0;
  }

  undo(now: Draft): Draft | null {
    return this.#swap(this.#past, this.#future, now);
  }

  redo(now: Draft): Draft | null {
    return this.#swap(this.#future, this.#past, now);
  }

  #swap(from: Draft[], to: Draft[], now: Draft): Draft | null {
    const draft = from.pop();
    if (!draft) return null;
    to.push(now);
    this.separate();
    return draft;
  }
}
