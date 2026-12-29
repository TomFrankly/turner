import { writeBatches, readBatches, type BookEdit, type EditBatch } from '@turner/core';

const prefix = 'turner:edits:';
/** Told apart from the edits of other tabs and visits, which have places of their own and cannot be written over. */
const client = crypto.randomUUID().slice(0, 13);

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** The edits to a page that are not known to be in its book yet, kept in the browser. */
export class Outbox {
  readonly #place: string;
  readonly #store: Store | undefined;
  /** What this visit made, for browsers that keep nothing. */
  readonly #own: EditBatch[] = [];
  /** Edits that found no place in the browser, and are lost when the page is closed. */
  isAtRisk = false;
  #seq = 0;

  constructor(pageId: string, store: Store | undefined = browserStore()) {
    this.#place = `${prefix}${bare(pageId)}:`;
    this.#store = store;
  }

  add(edits: readonly BookEdit[]): void {
    this.#own.push({ client, seq: ++this.#seq, at: new Date().toISOString(), edits: [...edits] });
    this.#keep(this.#place + client, this.#own);
  }

  /** Those of earlier visits first, each in order. */
  all(): EditBatch[] {
    const places = Array.from({ length: this.#store?.length ?? 0 }, (_, i) => this.#store!.key(i));
    const others = places
      .filter((key) => key?.startsWith(this.#place) && key !== this.#place + client)
      .map((key) => readBatches(this.#store!.getItem(key!) ?? '').batches)
      .sort(([a], [b]) => (a && b ? a.at.localeCompare(b.at) : 0));
    return [...others.flat(), ...this.#own];
  }

  /** Forgets the batches that are done. */
  settle(isDone: (batch: EditBatch) => boolean): void {
    const all = this.all();
    if (!all.some(isDone)) return;
    for (const name of new Set(all.filter(isDone).map((batch) => batch.client)))
      if (name !== client)
        this.#keep(
          this.#place + name,
          all.filter((batch) => batch.client === name && !isDone(batch)),
        );
    const own = this.#own.filter((batch) => !isDone(batch));
    if (own.length === this.#own.length) return;
    this.#own.splice(0, Infinity, ...own);
    this.#keep(this.#place + client, own);
  }

  #keep(place: string, batches: EditBatch[]): void {
    try {
      if (batches.length === 0) this.#store?.removeItem(place);
      else this.#store?.setItem(place, writeBatches(batches));
      this.isAtRisk = this.#store === undefined;
    } catch {
      this.isAtRisk = true;
    }
  }
}

const bare = (id: string): string => id.replaceAll('-', '');

/** Which of these pages have edits in this browser from an earlier visit. */
export function pagesWithEdits(ids: readonly string[], store = browserStore()): string[] {
  const kept = new Set(
    Array.from({ length: store?.length ?? 0 }, (_, i) => store!.key(i) ?? '').flatMap((key) =>
      key.startsWith(prefix) ? key.slice(prefix.length).split(':')[0]! : [],
    ),
  );
  return kept.size === 0 ? [] : ids.filter((id) => kept.has(bare(id)));
}

function browserStore(): Store | undefined {
  try {
    return localStorage;
  } catch {
    // Storage can be switched off for frames of other sites.
    return undefined;
  }
}
