import {
  type Book,
  type BookEdit,
  type BookSaver,
  type EditBatch,
  type ShelfBook,
  withEdits,
} from '@turner/core';
import {
  deriveColor,
  file,
  type FiledNote,
  type Filer,
  type Filing,
  type FilingTag,
} from '@turner/library';

const LINE = 'line-1';

/**
 * A cabinet that takes new notes and drawers. They are kept in memory, as is what is written in them, and are gone when
 * the page is loaded anew.
 */
export class MadeHere implements Filer {
  readonly #notes: FiledNote[];
  readonly #tags: FilingTag[];
  readonly #texts = new Map<string, Book>();
  #count = 0;

  constructor(notes: readonly FiledNote[], tags: readonly FilingTag[]) {
    this.#notes = [...notes];
    this.#tags = [...tags];
  }

  get books(): readonly ShelfBook[] {
    return this.#notes.map(({ book }) => book);
  }

  get filing(): Filing {
    return file(this.#notes, this.#tags);
  }

  /** The text of a note that was made here. */
  textOf(id: string): Book | undefined {
    return this.#texts.get(id);
  }

  async createNote({
    title,
    tagIds,
    color,
  }: Parameters<NonNullable<Filer['createNote']>>[0]): Promise<ShelfBook> {
    const book: ShelfBook = { id: this.#nextId('note'), title, author: '' };
    book.color = color ?? deriveColor(book);
    this.#texts.set(book.id, {
      meta: { title, author: '', language: 'en' },
      sections: [
        {
          id: 'section-1',
          kind: 'chapter',
          blocks: [{ type: 'paragraph', id: LINE, editable: true, inlines: [] }],
        },
      ],
      writing: { title: [{ text: title }] },
    });
    this.#notes.push({ book, tagIds });
    return book;
  }

  async createTag({
    icon,
    ...tag
  }: Parameters<NonNullable<Filer['createTag']>>[0]): Promise<FilingTag> {
    const made = { id: this.#nextId('drawer'), ...tag, ...(icon && { icon: { emoji: icon } }) };
    this.#tags.push(made);
    return made;
  }

  async renameTag(id: string, title: string): Promise<void> {
    this.#change(id, { title });
  }

  async setTagIcon(id: string, emoji: string): Promise<void> {
    this.#change(id, { icon: { emoji } });
  }

  #change(id: string, changes: Partial<FilingTag>): void {
    const at = this.#tags.findIndex((tag) => tag.id === id);
    if (at < 0) throw new Error('This drawer is not there any more.');
    this.#tags[at] = { ...this.#tags[at]!, ...changes };
  }

  saverFor(id: string): BookSaver | undefined {
    if (!this.#texts.has(id)) return undefined;
    const client = this.#nextId('visit');
    let seq = 0;
    return {
      save: (edits: readonly BookEdit[]) => {
        const batch: EditBatch = {
          client,
          seq: ++seq,
          at: new Date().toISOString(),
          edits: [...edits],
        };
        const text = withEdits(this.#texts.get(id)!, [batch]);
        this.#texts.set(id, text);
        const note = this.#notes.find(({ book }) => book.id === id)!;
        const { title } = text.meta;
        if (note.book.title !== title) note.book = { ...note.book, title };
      },
      flush() {},
      state: { kind: 'saved' },
      subscribe: () => () => {},
    };
  }

  #nextId(kind: string): string {
    return `${kind}-made-here-${++this.#count}`;
  }
}
