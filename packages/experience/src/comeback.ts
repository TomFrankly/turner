/** Where `Comeback` keeps its record between visits. */
export interface Drawer {
  recall(): unknown;
  keep(value: unknown): void;
}

interface Visit {
  /** The book that was open, or on its way to the reader. */
  open?: string | undefined;
  /** Where the reader was in the furniture; what that means is for the furniture to know. */
  place?: unknown;
  /** The page was left, or put in the background, in an orderly way. */
  left?: boolean;
  /** When pages ended without that, ms since the epoch: the system took the memory, or the graphics card, away. */
  ends: number[];
}

/** Two ends within this time are no accident, ms. */
const SPELL = 10 * 60_000;
/** For how long afterwards the page takes less, ms. */
const CAREFUL = 24 * 60 * 60_000;

/**
 * Remembers which book is open, so that a page that is loaded anew can show it again. A phone may end a page at any
 * time without a word to it, so this is written as things happen and not on leaving; and a page that keeps being
 * ended is told so, that it may ask for less.
 */
export class Comeback {
  readonly #drawer: Drawer;
  readonly #now: () => number;
  readonly #book: string | undefined;
  readonly #place: unknown;
  #visit: Visit;

  constructor(drawer: Drawer, now: () => number = Date.now) {
    this.#drawer = drawer;
    this.#now = now;
    const { open, place, left, ends } = read(drawer.recall());
    this.#place = place;
    this.#visit = { open, place, left: false, ends: ends.filter((end) => now() - end < CAREFUL) };
    if (left === false) this.#visit.ends.push(now());
    // A third time in a row the book itself may be what is too much.
    this.#book = this.#recent >= 3 ? undefined : open;
    this.#visit.open = this.#book;
    this.#write();
  }

  /** The book to begin with. */
  get book(): string | undefined {
    return this.#book;
  }

  /** Where to begin. */
  get place(): unknown {
    return this.#place;
  }

  /** The reader has gone to another place in the furniture. */
  set at(place: unknown) {
    if (JSON.stringify(this.#visit.place) === JSON.stringify(place)) return;
    this.#visit.place = place;
    this.#write();
  }

  /** Whether the page has lately been ended more than once in a short time. */
  get careful(): boolean {
    return this.#visit.ends.some((end, i, ends) => i > 0 && end - ends[i - 1]! < SPELL);
  }

  /** A book is being opened, or with undefined there is none any more. */
  set open(book: string | undefined) {
    if (this.#visit.open === book) return;
    this.#visit.open = book;
    this.#write();
  }

  /** The page goes out of sight, where it may be ended without anything being wrong, or comes back. */
  set left(left: boolean) {
    if (this.#visit.left === left) return;
    this.#visit.left = left;
    this.#write();
  }

  /** Something was taken away while the page went on. */
  interrupted(): void {
    this.#visit.ends.push(this.#now());
    this.#write();
  }

  get #recent(): number {
    return this.#visit.ends.filter((end) => this.#now() - end < SPELL).length;
  }

  #write(): void {
    this.#visit.ends = this.#visit.ends.slice(-6);
    this.#drawer.keep(this.#visit);
  }
}

function read(value: unknown): Visit {
  const { open, place, left, ends } = (value ?? {}) as Partial<Record<keyof Visit, unknown>>;
  return {
    ...(typeof open === 'string' && { open }),
    ...(place !== undefined && { place }),
    ...(typeof left === 'boolean' && { left }),
    ends: Array.isArray(ends) ? ends.filter((end) => typeof end === 'number') : [],
  };
}
