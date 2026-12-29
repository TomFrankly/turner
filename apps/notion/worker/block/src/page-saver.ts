import {
  readBatches,
  writeBatches,
  type BookEdit,
  type BookSaver,
  type EditBatch,
  type EditLedger,
  type SaveState,
} from '@turner/core';
import type { Outbox } from './outbox.ts';

/** A page as Notion has it. */
export interface EditedPage {
  /** What is in the property for edits; `undefined` if there is none that this reader can see. */
  edits: string | undefined;
  /** Tells one published book from another. */
  book: string | undefined;
}

/** How the block reaches a page. */
export interface PageDesk {
  read(): Promise<EditedPage>;
  /** Replaces what is in the property. Rejects with `NotSaved`. */
  write(edits: string): Promise<void>;
  /** Which edits are in the book that `read` told of last. */
  ledger(): Promise<EditLedger>;
  /** Says that there is something new in the property. `isLast`: the reader may be about to leave. */
  announce?(isLast: boolean): void;
}

export class NotSaved extends Error {
  /** Trying again will not help. */
  readonly isFinal: boolean;
  constructor(message: string, isFinal: boolean) {
    super(message);
    this.isFinal = isFinal;
  }
}

/** The API takes 100 pieces of 2,000 characters. Others may be writing at the same time. */
const longest = 170_000;
/** Between attempts, milliseconds. The last goes on. */
const pauses = [2_000, 5_000, 15_000, 60_000];

/**
 * Brings the edits of an outbox to a page, by way of one of its properties, from where the Worker takes them. They stay in
 * the outbox until a published book says that it has them: whatever becomes of the property, they are put there again.
 */
export class PageSaver implements BookSaver {
  readonly #outbox: Outbox;
  readonly #desk: PageDesk;
  readonly #listeners = new Set<(state: SaveState) => void>();
  #state: SaveState = { kind: 'saved' };
  #known: EditedPage | undefined;
  #settled: string | undefined;
  #working: Promise<void> | undefined;
  #isStale = false;
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(outbox: Outbox, desk: PageDesk) {
    this.#outbox = outbox;
    this.#desk = desk;
  }

  get state(): SaveState {
    return this.#state;
  }

  subscribe(listener: (state: SaveState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  save(edits: readonly BookEdit[]): void {
    if (edits.length === 0) return;
    for (const part of parts(edits)) this.#outbox.add(part);
    this.#say({ kind: 'saving' });
    this.check();
  }

  /** Sends at once, going by what the page was like: there may be no time to ask. */
  flush(): void {
    const { edits } = this.#known ?? {};
    if (edits !== undefined && this.#state.kind !== 'saved') {
      const next = this.#with(withoutClaims(edits));
      if (next !== undefined && this.#missing(edits).length > 0)
        this.#desk.write(next).catch(() => {});
    }
    if (this.#outbox.all().length > 0) this.#desk.announce?.(true);
  }

  /** To be called when the page may have changed. Finds out what has arrived, and sends what has not. */
  check(): void {
    if (this.#outbox.all().length === 0) return;
    if (this.#working) {
      this.#isStale = true;
      return;
    }
    clearTimeout(this.#timer);
    this.#working = this.#work()
      .then((isAll) => {
        this.#failures = 0;
        if (!isAll) {
          this.#timer = setTimeout(() => this.check(), pauses.at(-1));
          return this.#say({ kind: 'saving' });
        }
        const message = 'This browser does not keep them, so leave the page open for a moment.';
        this.#say(
          this.#outbox.isAtRisk && this.#outbox.all().length > 0
            ? { kind: 'failed', message, final: false }
            : { kind: 'saved' },
        );
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        const final = error instanceof NotSaved && error.isFinal;
        this.#say({ kind: 'failed', message, final });
        if (final) return;
        const pause = pauses[Math.min(this.#failures++, pauses.length - 1)]!;
        this.#timer = setTimeout(() => this.check(), pause);
      })
      .finally(() => {
        this.#working = undefined;
        if (!this.#isStale) return;
        this.#isStale = false;
        this.check();
      });
  }

  /** @returns whether everything is in the property, or in the book already */
  async #work(): Promise<boolean> {
    const page = await this.#desk.read();
    this.#known = page;
    if (page.edits === undefined)
      throw new NotSaved('This page has no property that takes edits.', true);
    if (this.#missing(page.edits).length === 0) return true;
    // Either they never got there, or they have been there and are done.
    if (page.book !== undefined && page.book !== this.#settled) {
      const { done } = await this.#desk.ledger();
      this.#outbox.settle(({ client, seq }) => seq <= (done[client] ?? 0));
      this.#settled = page.book;
    }
    if (this.#missing(page.edits).length === 0) return true;
    const next = this.#with(page.edits);
    if (next === undefined) {
      if (readBatches(page.edits).batches.length === 0)
        throw new NotSaved('This is too long to be saved at once.', true);
      // The Worker makes room.
      return false;
    }
    await this.#desk.write(next);
    this.#desk.announce?.(false);
    this.#known = { ...page, edits: next };
    return this.#missing(next).length === 0;
  }

  #missing(text: string): EditBatch[] {
    const there = new Set(readBatches(text).batches.map(nameOf));
    return this.#outbox.all().filter((batch) => !there.has(nameOf(batch)));
  }

  /** The text of the property with the outbox added, as much of it as there is room for; `undefined` if there is none. */
  #with(text: string): string | undefined {
    const missing = this.#missing(text);
    if (missing.length === 0) return text;
    const { batches, others } = readBatches(text);
    let next: string | undefined;
    for (let count = 1; count <= missing.length; count++) {
      const longer = [...others, writeBatches([...batches, ...missing.slice(0, count)])].join('\n');
      if (longer.length > longest) break;
      next = longer;
    }
    return next;
  }

  #say(state: SaveState): void {
    if (JSON.stringify(state) === JSON.stringify(this.#state)) return;
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }
}

/** What a run of the Worker puts there while it works. By the time that this is written back, it may have gone. */
const withoutClaims = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !line.startsWith('{"turner":"claim"'))
    .join('\n');

/** So that a long text pasted at once fits. */
function parts(edits: readonly BookEdit[]): BookEdit[][] {
  const out: BookEdit[][] = [];
  let size = Infinity;
  for (const edit of edits) {
    const length = JSON.stringify(edit).length;
    if (size + length > longest / 2) {
      out.push([]);
      size = 0;
    }
    out.at(-1)!.push(edit);
    size += length;
  }
  return out;
}

const nameOf = ({ client, seq }: EditBatch): string => `${client} ${seq}`;
