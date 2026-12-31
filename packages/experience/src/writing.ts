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

/**
 * One open book as something to write in. A press on its text begins that by itself; this says when it has begun and how far
 * it has been saved.
 */
export class Writing {
  readonly bar: WritingBar;
  readonly #options: WritingOptions;
  readonly #unsubscribe: () => void;
  readonly #writer: Writer;
  #refused = false;
  /** As others know it. */
  #title: string;

  constructor(options: WritingOptions) {
    this.#options = options;
    this.#title = options.book.meta.title;
    const { editing, session, saver, notes, onChange, onStroke } = options;
    const writer = new editing.Writer(session, options.book, {
      saver,
      ...(notes && { notes }),
      onEnter: () => {
        this.bar.show(writer);
        onChange(true);
      },
      onExit: () => this.end(),
      label: `Text of ${session.text.title}`,
    });
    this.#writer = writer;
    writer.addEventListener('change', () => {
      this.bar.show(writer);
      this.#showState();
      if (writer.active) onStroke();
    });
    this.bar = new WritingBar({
      style: (style) => writer.toggleStyle(style),
      kind: (kind) => writer.toggleKind(kind),
      undo: () => writer.undo(),
      redo: () => writer.redo(),
      done: () => this.end(),
    });
    this.#unsubscribe = saver.subscribe((state) => this.#tell(state));
    this.#tell(saver.state);
  }

  get active(): boolean {
    return this.#writer.active;
  }

  /** Whether anything can still be written here. */
  get possible(): boolean {
    return !this.#refused;
  }

  /** Makes the first press quick. For idle time. */
  prepare(): Promise<void> {
    return this.#writer.prepare();
  }

  /** Call it in the handler of a key or a click, or phones will not show a keyboard. */
  begin(): void {
    if (!this.#refused) this.#writer.begin();
  }

  /** Takes the caret away. The next press on the text brings it back. */
  end(): void {
    if (!this.active) return;
    this.#writer.rest();
    this.#options.onChange(false);
    this.#tellTitle();
  }

  /** At once, for when the session is about to go. What was written is handed over all the same. */
  dispose(): void {
    const { active } = this;
    this.#writer.dispose();
    if (active) this.#options.onChange(false);
    this.#tellTitle();
    this.#unsubscribe();
    this.bar.element.remove();
  }

  /** One that has been wiped out is not taken over: the note keeps its last. */
  #tellTitle(): void {
    const { title } = this.#writer.book.meta;
    if (!title || title === this.#title) return;
    this.#title = title;
    this.#options.onTitle(title);
  }

  /** Nothing is called saved that the saver has not even been given. */
  #showState(): void {
    const { state } = this.#options.saver;
    this.bar.setState(state.kind === 'saved' && this.#writer.pending ? { kind: 'saving' } : state);
  }

  #tell(state: SaveState): void {
    this.#showState();
    if (state.kind !== 'failed' || !state.final || this.#refused) return;
    this.#refused = true;
    this.end();
    this.#writer.dispose();
    this.#options.onRefusal(state.message);
  }
}
