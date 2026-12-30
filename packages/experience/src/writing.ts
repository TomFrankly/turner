import type { Book, BookSaver, SaveState } from '@turner/core';
import type { KnownNote, Writer } from '@turner/editing';
import type { ReadingSession } from '@turner/reading';
import { WritingBar } from './ui/writing-bar.ts';

export interface WritingOptions {
  session: ReadingSession;
  /** The text of the session. */
  book: Book;
  saver: BookSaver;
  editing: typeof import('@turner/editing');
  /** What can be mentioned besides dates, asked anew each time. */
  notes?: () => readonly KnownNote[];
  /** The reader has begun to write, or has finished. */
  onChange(active: boolean): void;
  /** Something has been written, or the caret moved. */
  onStroke(): void;
  /** The book has another title from now on. */
  onTitle(title: string): void;
  /** No more can be written here, for this reason. */
  onRefusal(message: string): void;
}

/** One open book as something to write in: begins and ends the writing, and says how far it has been saved. */
export class Writing {
  readonly bar: WritingBar;
  readonly #options: WritingOptions;
  readonly #unsubscribe: () => void;
  #book: Book;
  #writer: Writer | undefined;
  #refused = false;
  /** As others know it. */
  #title: string;

  constructor(options: WritingOptions) {
    this.#options = options;
    this.#book = options.book;
    this.#title = options.book.meta.title;
    this.bar = new WritingBar({
      style: (style) => this.#writer?.toggleStyle(style),
      kind: (kind) => this.#writer?.toggleKind(kind),
      undo: () => this.#writer?.undo(),
      redo: () => this.#writer?.redo(),
      done: () => void this.end(),
    });
    const { saver } = options;
    this.#unsubscribe = saver.subscribe((state) => this.#tell(state));
    this.#tell(saver.state);
  }

  get active(): boolean {
    return this.#writer !== undefined;
  }

  /** Call it in the handler of a click, or phones will not show a keyboard. */
  begin(): void {
    if (this.#writer || this.#refused) return;
    const { editing, session, saver, notes, onChange, onStroke } = this.#options;
    const writer = new editing.Writer(session, this.#book, {
      saver,
      ...(notes && { notes }),
      onExit: () => void this.end(),
      label: `Text of ${session.text.title}`,
    });
    this.#writer = writer;
    writer.addEventListener('change', () => {
      this.bar.show(writer);
      onStroke();
    });
    this.bar.show(writer);
    onChange(true);
  }

  /** Resolves when the book can be shut. */
  async end(): Promise<void> {
    const writer = this.#writer;
    if (!writer) return;
    this.#writer = undefined;
    const closed = writer.close();
    this.#options.onChange(false);
    this.#book = writer.book;
    this.#tellTitle();
    try {
      await closed;
    } catch (error) {
      // What was written has been handed over all the same.
      console.error(error);
    }
    this.#book = writer.book;
  }

  /** At once, for when the session is about to go. What was written is handed over all the same. */
  dispose(): void {
    if (this.#writer) {
      this.#options.onChange(false);
      this.#book = this.#writer.book;
      this.#tellTitle();
      this.#writer.dispose();
    }
    this.#writer = undefined;
    this.#unsubscribe();
    this.bar.element.remove();
  }

  /** One that has been wiped out is not taken over: the note keeps its last. */
  #tellTitle(): void {
    const { title } = this.#book.meta;
    if (!title || title === this.#title) return;
    this.#title = title;
    this.#options.onTitle(title);
  }

  #tell(state: SaveState): void {
    this.bar.setState(state);
    if (state.kind !== 'failed' || !state.final || this.#refused) return;
    this.#refused = true;
    void this.end();
    this.#options.onRefusal(state.message);
  }
}
