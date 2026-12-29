import { NEW_ID, type Block, type Book, type BookEdit, type BookSaver } from '@turner/core';
import { bare } from './new-rows.ts';

const place = 'turner:made:';

/** The text of a page with nothing on it, as the Worker is going to publish it. */
export const blankBook = (title: string): Book => ({
  meta: { title, author: '', language: 'en' },
  sections: [],
  writing: { title: title ? [{ text: title }] : [] },
});

/**
 * Pages made here that have no published text yet, which are therefore known to be blank. Of any other page without one the
 * block cannot tell. Kept in the browser, as the Worker may take a minute.
 */
export class MadePages {
  readonly #ids: Set<string>;
  readonly #store: Storage | undefined;

  constructor(store = browserStore()) {
    this.#store = store;
    const keys = Array.from({ length: store?.length ?? 0 }, (_, i) => store!.key(i) ?? '');
    this.#ids = new Set(
      keys.filter((key) => key.startsWith(place)).map((key) => key.slice(place.length)),
    );
  }

  has(id: string): boolean {
    return this.#ids.has(bare(id));
  }

  add(id: string): void {
    this.#ids.add(bare(id));
    try {
      this.#store?.setItem(place + bare(id), '1');
    } catch {
      // There is no room. It is then known until the block is closed.
    }
  }

  /** The page has a text. */
  forget(id: string): void {
    if (this.#ids.delete(bare(id))) this.#store?.removeItem(place + bare(id));
  }
}

function browserStore(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    // Storage can be switched off for frames of other sites.
    return undefined;
  }
}

/**
 * A text without any blocks has no place to begin to write. This gives it an empty line, which the source of the book does
 * not have, and tells the source of it once something is written there.
 */
export class FirstLine {
  /** Told apart from the lines of other visits to the same page. */
  #id = newLine();
  #isTold = false;

  in(book: Book): Book {
    if (!book.writing || book.sections.some(({ blocks }) => blocks.length > 0)) return book;
    if (this.#isTold) {
      // It has been taken away again.
      this.#id = newLine();
      this.#isTold = false;
    }
    const line: Block = { type: 'paragraph', id: this.#id, editable: true, inlines: [] };
    const [first = { id: 'section-1', kind: 'chapter' as const }, ...others] = book.sections;
    return { ...book, sections: [{ ...first, blocks: [line] }, ...others] };
  }

  /** The same edits, with the line put in before the first that needs it. */
  before(edits: readonly BookEdit[]): readonly BookEdit[] {
    const isNeeded = edits.some(
      (edit) =>
        edit.id === this.#id ||
        ('after' in edit && edit.after === this.#id) ||
        ('parent' in edit && edit.parent === this.#id),
    );
    if (this.#isTold || !isNeeded) return edits;
    this.#isTold = true;
    const line: BookEdit = {
      type: 'insert',
      id: this.#id,
      after: null,
      parent: null,
      kind: 'paragraph',
      inlines: [],
    };
    return [line, ...edits];
  }

  for(saver: BookSaver): BookSaver {
    return {
      save: (edits) => saver.save(this.before(edits)),
      flush: () => saver.flush(),
      get state() {
        return saver.state;
      },
      subscribe: (listener) => saver.subscribe(listener),
    };
  }
}

const newLine = (): string => `${NEW_ID}first-${crypto.randomUUID().slice(0, 13)}`;
