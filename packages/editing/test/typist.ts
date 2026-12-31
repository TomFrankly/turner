import type { Book, BookEdit } from '@turner/core';
import { withEdits } from '@turner/core';
import type { PageCarets } from '@turner/typeset/carets';
import { documentOf } from '../src/document.ts';
import { type Draft, remove } from '../src/draft.ts';
import type { EditorHost } from '../src/engine/index.ts';
import { Writer } from '../src/writer.ts';
import { Desk } from './desk.ts';

// A whole `Writer` without a browser: somebody types faster than the pages can be set, and the editor comes when it likes.

export const LINES = 12;
const COLUMNS = 40;
const LINE = 10;
const LETTER = 5;

/** Deterministic noise in 0..1. */
export function noise(seed: number): () => number {
  let state = (seed * 7919 + 17) % 2147483647;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** Enough of an element for a field and its style. */
class FakeElement extends EventTarget {
  static active: FakeElement | null = null;
  style = {};
  lang = '';
  value = '';
  setAttribute() {}
  remove() {
    this.blur();
  }
  getRootNode() {
    return { activeElement: FakeElement.active };
  }
  focus() {
    if (FakeElement.active === this) return;
    FakeElement.active?.blur();
    FakeElement.active = this;
    this.dispatchEvent(new Event('focus'));
  }
  blur() {
    if (FakeElement.active !== this) return;
    FakeElement.active = null;
    this.dispatchEvent(new Event('blur'));
  }
}

/** What stands in for `src/engine`, by the plugins and rules of the real editor. */
export class FakeEditor {
  static latest: FakeEditor | undefined;
  readonly view = { dom: new FakeElement() };
  readonly born = performance.now();
  readonly desk: Desk;
  readonly host: EditorHost;
  composing = false;
  styles = [];
  canUndo = false;
  canRedo = false;
  canUndoShortcut = false;

  constructor(_parent: unknown, draft: Draft, _label: string, host: EditorHost) {
    this.desk = new Desk(draft);
    this.host = host;
    FakeEditor.latest = this;
  }
  #do(act: () => void): void {
    const { state } = this.desk;
    act();
    const { doc, selection } = this.desk.state;
    if (doc !== state.doc || !selection.eq(state.selection)) this.host.changed(this.draft);
  }
  get draft() {
    return this.desk.draft;
  }
  get focused() {
    return FakeElement.active === this.view.dom;
  }
  focus() {
    this.view.dom.focus();
  }
  blur() {
    this.view.dom.blur();
  }
  flush() {}
  dispose() {
    this.view.dom.remove();
  }
  place() {}
  undoShortcut() {
    return false;
  }
  apply(operation: (draft: Draft) => Draft, label?: string | null) {
    this.#do(() => this.desk.apply(operation, label));
  }
  type(text: string) {
    this.#do(() => this.desk.type(text));
  }
  press(event: KeyboardEvent) {
    this.host.key(event);
  }
  get query(): string | null {
    const { document, selection } = this.draft;
    const block = document.blocks.find(({ id }) => id === selection.focus.block)!;
    if (block.kind === 'solid') return null;
    const typed = /(?:^|\s)\/(\w*)$/.exec(block.text.text.slice(0, selection.focus.offset))?.[1];
    return typed !== undefined && this.desk.slashLabels(typed).length > 0 ? typed : null;
  }
  pick() {
    this.#do(() => this.desk.slash(this.query!));
  }
  /** What the browser does with a key that nobody else wants. */
  own(event: KeyboardEvent) {
    if (event.key.length === 1 && !event.ctrlKey) {
      if (this.host.isWaiting()) this.host.run(() => this.type(event.key));
      else this.type(event.key);
    } else if (event.key === 'Backspace')
      this.apply((draft) => remove(draft, -1, 'character'), 'Delete');
  }
}

export class FakeMenus {
  readonly #editor: FakeEditor;
  constructor(_parent: unknown, editor: FakeEditor) {
    this.#editor = editor;
  }
  get open() {
    return this.#editor.query !== null;
  }
  key(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !this.open) return false;
    this.#editor.pick();
    return true;
  }
  show() {}
  update() {}
  dispose() {}
}

export class FakeHandles {
  show() {}
  dispose() {}
}

export interface Slowness {
  random: () => number;
  /** Longest time that the pages take, ms. */
  layout: number;
  /** Share of the layouts that come to nothing. */
  aborts: number;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sets every letter as wide as the others, some lines to a page, after a while or not at all. */
class FakeSession extends EventTarget {
  carets: PageCarets[] = [];
  lift = 0;
  page = 0;
  writer: unknown;
  readonly summary = { trim: { width: COLUMNS * LETTER, height: LINES * LINE } };
  #settling = 0;
  #busy = false;
  /** Goes up when the pages are exchanged for others. */
  #volume = 0;

  constructor(readonly slowness: Slowness) {
    super();
  }
  async prepareText() {
    await this.setText(null);
  }
  async setText(book: Book | null) {
    const { random, layout, aborts } = this.slowness;
    if (this.#busy && book) throw new Error('Two layouts at a time');
    if (book) this.#busy = true;
    const volume = this.#volume;
    try {
      await wait(random() * layout);
      if (volume !== this.#volume || random() < aborts)
        throw new DOMException('signal is aborted without reason', 'AbortError');
    } finally {
      if (book) this.#busy = false;
    }
    if (book) this.carets = set(book);
  }
  /** In another type. */
  exchange(writer: Writer) {
    this.#volume++;
    this.carets = [];
    writer.reset();
  }
  turnTo(page: number) {
    this.dispatchEvent(Object.assign(new Event('hold'), { active: true }));
    this.goToPage(page);
    this.dispatchEvent(Object.assign(new Event('hold'), { active: false }));
  }
  goToPage(page: number) {
    this.page = page;
    this.#settling++;
    setTimeout(() => {
      this.#settling--;
      this.dispatchEvent(new Event('place'));
    }, this.slowness.layout);
  }
  shows(page: number) {
    return this.#settling === 0 && page === this.page;
  }
  placeInWindow({ x, y }: { x: number; y: number }) {
    return { x: x * 400, y: y * 600 };
  }
  placeNear() {
    return null;
  }
  setMarks() {}
}

function set(book: Book): PageCarets[] {
  const lines = documentOf(book).blocks.flatMap((block) => {
    if (block.kind === 'solid') return [];
    const { text } = block.text;
    const count = Math.max(1, Math.ceil(text.length / COLUMNS));
    return Array.from({ length: count }, (_, i) => {
      const from = i * COLUMNS;
      const length = Math.min(COLUMNS, text.length - from) + 1;
      const offsets = Array.from({ length }, (_, n) => from + n);
      return { block: block.id, offsets, xs: offsets.map((n) => (n - from) * LETTER) };
    });
  });
  const pages = Array.from({ length: Math.ceil(lines.length / LINES) }, (_, page) => ({
    left: 0,
    boxes: [],
    lines: lines.slice(page * LINES, (page + 1) * LINES).map((line, i) => ({
      ...line,
      top: i * LINE,
      height: LINE,
      baseline: i * LINE + 8,
    })),
  }));
  return pages;
}

/** Somebody at a note, with what a browser does for them. */
export class Typist {
  readonly session: FakeSession;
  readonly writer: Writer;
  readonly batches: BookEdit[][] = [];
  /** Keys that nobody was there for. */
  lost = '';
  readonly #book: Book;
  #time = 0;

  constructor(book: Book, slowness: Slowness) {
    FakeElement.active = null;
    FakeEditor.latest = undefined;
    this.#book = book;
    this.session = new FakeSession(slowness);
    this.writer = new Writer(this.session as never, book, {
      parent: { appendChild() {} } as never,
      saver: { save: (edits) => void this.batches.push([...edits]), flush() {} },
      onExit: () => this.writer.rest(),
    });
  }

  key(key: string, more: Partial<KeyboardEvent> = {}): void {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...more });
    const field = FakeElement.active;
    if (!field) {
      this.lost += key;
      return;
    }
    const editor = FakeEditor.latest;
    if (editor?.focused) {
      if (!editor.host.key(event as never)) editor.own(event as never);
      return;
    }
    field.dispatchEvent(event);
    if (event.defaultPrevented || (more.ctrlKey && key !== 'Backspace')) return;
    if (key === 'Backspace') field.value = field.value.slice(0, -1);
    else if (key === 'Enter') field.value += '\n';
    else if (key.length === 1) field.value += key;
    else return;
    field.dispatchEvent(new Event('input'));
  }

  end(): void {
    this.key('End', { ctrlKey: true });
  }

  press(page: number, x: number, y: number): void {
    this.#time += 1000;
    const how = { extend: false, touch: false, held: false, time: this.#time };
    this.writer.press({ page, x, y }, how);
    this.writer.release();
  }

  /** The book as the source has it. */
  get saved(): Book {
    return this.batches.reduce(
      (before, edits) =>
        withEdits(before, [{ client: 'c', seq: 1, at: '2026-01-01T00:00:00Z', edits }]),
      this.#book,
    );
  }
}

/** Puts in place what `Writer` finds in a browser. */
export function browser(): Record<string, unknown> {
  const document = Object.assign(new EventTarget(), {
    createElement: () => new FakeElement(),
    visibilityState: 'visible',
  });
  class FakeKey extends Event {
    key = '';
    constructor(type: string, about: { key: string }) {
      super(type);
      this.key = about.key;
    }
  }
  return {
    window: Object.assign(new EventTarget(), { innerHeight: 600 }),
    document,
    KeyboardEvent: FakeKey,
    reportError: () => {},
  };
}
