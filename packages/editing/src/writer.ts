import {
  type BlockKind,
  type Book,
  type BookSaver,
  type InlineStyle,
  TITLE_ID,
} from '@turner/core';
import type {
  PageMarks,
  PagePlace,
  PageRect,
  PageWriter,
  ReadingSession,
  TextPress,
} from '@turner/reading';
import {
  caretAt,
  type CaretMove,
  moveCaret,
  type PageCarets,
  positionAt,
  rangeRects,
  type TextPosition,
} from '@turner/typeset/carets';
import { bookOf, type Document, documentOf, isPart, type PartKind, withTitle } from './document.ts';
import {
  breakLine,
  caret,
  type Draft,
  extreme,
  goOn,
  indexOf,
  insertText,
  isCollapsed,
  moved,
  ordered,
  remove,
  splitBlock,
  tab,
  takesTab,
  textBlock,
  textFrom,
  toggleKind,
  toggleTodo,
  type Unit,
} from './draft.ts';
import { EditLog } from './edits.ts';
import type { Anchor, Editor, End, Handles, Known, Menus } from './engine/index.ts';
import { FirstField } from './first-field.ts';
import { wordAt } from './rich-text.ts';

export interface WriterOptions {
  /** Where changes go. Without one they last as long as the session. */
  saver?: Pick<BookSaver, 'save' | 'flush'>;
  /** The reader has pressed Escape. */
  onExit?: () => void;
  /** What assistive technology calls the field that is written in. */
  label?: string;
  /**
   * Holds the hidden text field and the menus beside the caret; by default the body. A modal dialog has to, or the field
   * could not have the focus. The menus take their colours from it.
   */
  parent?: Node;
  /** The other notes, which can be mentioned after `@` or `[[`. Asked for whenever the list changes. */
  notes?: () => readonly Known[];
}

/** Changes are handed over after a rest of this length, ms. */
const REST = 1500;
/** The caret is shown and hidden for so long, ms. */
const BLINK = 530;
/** Clicks closer together than this count as one gesture, ms and shares of a page. */
const AGAIN_TIME = 450;
const AGAIN_DISTANCE = 0.02;
/** Width of the caret, points. */
const CARET = 1.1;
/** Room for error around the box of a to-do, points. */
const NEAR = 4;
/** A strip along the fore-edge still turns the page when clicked: its share of the page. */
const FORE_EDGE = 0.07;
/** And so do its corners, which are empty: shares of its width and height. */
const CORNER = { width: 0.14, height: 0.08 };
/** Least room between the line being written and what covers the window below it, px. */
const CLEARANCE = 56;
/** A window that has lost more than this of its height has a keyboard on it, px. */
const KEYBOARD = 80;

const APPLE = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

/**
 * Lets a reader write in the open book of a session: has the pages set and drawn again as the text changes, shows the
 * caret and the selection, and turns to the page that the caret goes on to. The text is held by an editor that nobody
 * sees and that is loaded for the first writing. Typing changes it at once, whether or not its page can be seen yet, so
 * nothing typed while a page turns is lost. Dispatches `change` when the text, the
 * selection or what `kind` and `styles` say may have changed.
 */
/** Fetches and prepares, in idle time, what a `Writer` for this text would begin with. */
export async function prepareWriting(session: ReadingSession, book: Book): Promise<void> {
  await import('./engine/index.ts');
  await session.prepareText(bookOf(documentOf(book)));
}

export class Writer extends EventTarget implements PageWriter {
  readonly #session: ReadingSession;
  readonly #options: WriterOptions;
  readonly #parent: Node;
  readonly #label: string;
  readonly #opened: Document;
  readonly #log: EditLog;
  /** Has the focus until the editor is there. */
  #first: FirstField | null;
  #editor: Editor | null = null;
  #menus: Menus | null = null;
  #handles: Handles | null = null;
  readonly #abort = new AbortController();
  /** As the editor has it. */
  #draft: Draft;
  #carets: readonly PageCarets[] = [];
  /** The document that `#carets` and the pages are of, or will be when they have been drawn. */
  #laid: Document | null = null;
  /** The caption without words that the pages have a line for. */
  #begun: string | undefined;
  /** Goes up when the pages have been set anew, in another type. */
  #settings = 0;
  #setting: Promise<void> | null = null;
  /** What has to wait for the editor or the new places of the lines, and everything done after it. */
  readonly #queue: (() => void)[] = [];
  /** There is no time left to wait: the lines are taken to be where they were last. */
  #hurried = false;
  /** Where the caret would like to be on lines long enough, points. */
  #goalX: number | undefined;
  /** The page of the caret is to be brought into view. */
  #seeking = false;
  #sought = -1;
  #untouched = true;
  /** What the latest press selected, which a drag goes on from by the same unit: 1 a place, 2 a word, 3 a block. */
  #pressed: { from: TextPosition; to: TextPosition; unit: number } | null = null;
  /** The to-do whose box was pressed, until the pointer goes elsewhere. */
  #box: string | undefined;
  /** Where the pointer has been dragged to, if the selection does not go there yet. */
  #dragged: PagePlace | null = null;
  /** The pointer is down, and menus would be in its way. */
  #selecting = false;
  /** The latest selection was made with a finger. */
  #touched = false;
  #press = { time: -Infinity, count: 0, place: { page: -1, x: 0, y: 0 } };
  #lit = true;
  #blink: ReturnType<typeof setInterval> | undefined;
  #rest: ReturnType<typeof setTimeout> | undefined;
  /** Lower end of the caret in the window, and how far the picture has been shifted for it, px. */
  #foot = 0;
  #lifted = 0;
  #closed = false;

  /** `book` is the text of the session. Create it in the handler of a click, or phones will not show a keyboard. */
  constructor(session: ReadingSession, book: Book, options: WriterOptions = {}) {
    super();
    this.#session = session;
    this.#options = options;
    const text = documentOf(book);
    const end = extreme(text, 1);
    if (!end) throw new Error('No block of this book can be changed.');
    this.#draft = { document: text, selection: caret(end.block, end.offset) };
    this.#opened = text;
    this.#log = new EditLog(text);
    this.#parent = options.parent ?? document.body;
    this.#label = options.label ?? 'Notebook';
    this.#first = new FirstField(this.#parent, this.#label, book.meta.language, (event) =>
      this.#key(event),
    );
    const listen = { signal: this.#abort.signal };
    for (const type of ['focus', 'blur'] as const)
      this.#first.element.addEventListener(type, () => this.#wake(), listen);
    window.addEventListener('pagehide', () => this.#leaveNow(true), listen);
    const onVisibility = () => document.visibilityState === 'hidden' && this.#leaveNow();
    document.addEventListener('visibilitychange', onVisibility, listen);
    for (const type of ['resize', 'scroll'] as const)
      window.visualViewport?.addEventListener(type, () => this.#keepClear(), listen);

    session.writer = this;
    session.addEventListener('place', this.#onScene);
    session.addEventListener('phase', this.#onScene);
    session.addEventListener('rest', this.#onScene);
    this.focus();
    this.#wake();
    void this.#set();
    this.#load().catch((error: unknown) => {
      // Without the editor there is no writing. What was typed so far is kept in closing.
      reportError(error);
      if (!this.#closed) this.#options.onExit?.();
    });
  }

  async #load(): Promise<void> {
    const { Editor, Handles, Menus } = await import('./engine/index.ts');
    const first = this.#first;
    // The caret begins on the page in view.
    await this.#setting;
    await first?.resting;
    if (this.#closed || !first) return;
    const editor = new Editor(this.#parent, this.#draft, this.#label, {
      changed: (draft) => this.#become(draft),
      key: (event) => this.#key(event),
      isWaiting: () => this.#queue.length > 0,
      run: (act) => this.#run(act),
      hurry: () => this.#hurry(),
      menus: (state) => this.#menus?.update(state),
      askForLink: () => this.#menus?.askForLink(),
    });
    this.#editor = editor;
    this.#menus = new Menus(this.#parent, editor, {
      anchorOf: (at) => this.#anchorOf(at),
      notes: () => this.#options.notes?.() ?? [],
    });
    this.#handles = new Handles(this.#parent, {
      drag: (end, x, y) => this.#dragEnd(end, x, y),
      release: () => this.release(),
    });
    const listen = { signal: this.#abort.signal };
    const field = editor.view.dom;
    // The page around it turns leaves with some of these.
    for (const type of ['keydown', 'keyup', 'keypress'] as const)
      field.addEventListener(type, (event) => event.stopPropagation(), listen);
    for (const type of ['focus', 'blur'] as const)
      field.addEventListener(type, () => this.#wake(), listen);
    const { text, focused } = first;
    this.#first = null;
    if (focused) editor.focus();
    first.dispose();
    // What was typed meanwhile came before what had to wait.
    text.split('\n').forEach((line, i) => {
      if (i > 0) editor.apply(splitBlock);
      for (const character of line) editor.type(character);
    });
    this.#wake();
    this.dispatchEvent(new Event('change'));
    this.#catchUp();
  }

  /** Of the block with the caret. */
  get kind(): BlockKind | PartKind {
    return textBlock(this.#draft.document, this.#draft.selection.focus.block)!.kind;
  }

  /** What text typed now would look like. */
  get styles(): readonly InlineStyle[] {
    return this.#editor?.styles ?? [];
  }

  get canUndo(): boolean {
    return this.#editor?.canUndo ?? false;
  }

  get canRedo(): boolean {
    return this.#editor?.canRedo ?? false;
  }

  /** The book as it has been written. */
  get book(): Book {
    return bookOf(this.#draft.document);
  }

  /** With what was typed before the editor came. */
  get #written(): Draft {
    const [begun = '', ...lines] = this.#first?.text.split('\n') ?? [];
    const goOn = (draft: Draft, line: string) => (line ? insertText(draft, line) : draft);
    return lines.reduce((draft, line) => goOn(splitBlock(draft), line), goOn(this.#draft, begun));
  }

  focus(): void {
    if (this.#editor) this.#editor.focus();
    else this.#first?.focus();
  }

  toggleStyle(style: InlineStyle): void {
    this.focus();
    this.#run(() => this.#editor!.toggle(style));
  }

  toggleKind(kind: BlockKind | 'code'): void {
    this.focus();
    this.#run(() => this.#change((draft) => toggleKind(draft, kind), 'Turn into'));
  }

  undo(): void {
    this.#run(() => this.#editor!.undo());
  }

  redo(): void {
    this.#run(() => this.#editor!.redo());
  }

  /** Ends the writing: hands over what was changed and sets the pages as if they had always been so. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#leaveFirst();
    // What waited for the pages to be set has its turn first.
    await this.#setting;
    if (this.#closed) return;
    this.dispose();
    await this.#session.setText(this.book);
  }

  /** Ends it at once, for a session about to be disposed of: hands over what was changed and leaves the pages alone. */
  dispose(): void {
    if (this.#closed) return;
    this.#leaveFirst();
    this.#editor?.flush();
    this.#hurry();
    const { document, selection } = this.#draft;
    this.#draft = { document: withTitle(document, this.#opened), selection };
    this.#leaveNow(true);
    this.#closed = true;
    this.#abort.abort();
    clearInterval(this.#blink);
    for (const type of ['place', 'phase', 'rest'] as const)
      this.#session.removeEventListener(type, this.#onScene);
    this.#menus?.dispose();
    this.#handles?.dispose();
    this.#editor?.dispose();
    this.#session.lift = 0;
    this.#session.writer = null;
  }

  /** The editor has not come in time. */
  #leaveFirst(): void {
    this.#draft = this.#written;
    this.#first?.dispose();
    this.#first = null;
  }

  // For the session.

  takes({ x, y, page }: PagePlace): boolean {
    const isCorner = Math.min(y, 1 - y) < CORNER.height;
    return (page % 2 === 0 ? 1 - x : x) > (isCorner ? CORNER.width : FORE_EDGE);
  }

  press(at: PagePlace, { extend, touch, held, time }: TextPress): void {
    // Now, as phones want it, not when the page has been set.
    this.focus();
    const { place, count, time: before } = this.#press;
    const near = Math.hypot(at.x - place.x, at.y - place.y) < AGAIN_DISTANCE;
    const again = near && at.page === place.page && time - before < AGAIN_TIME;
    const clicks = again || held ? count + 1 : 1;
    this.#press = { time, place: at, count: held ? 2 : clicks };
    this.#dragged = null;
    this.#selecting = true;
    this.#touched = touch;
    this.#run(() => this.#whenLaid(() => this.#begin(at, held ? 2 : clicks, extend)));
  }

  drag(at: PagePlace): void {
    const waits = this.#dragged !== null;
    this.#dragged = at;
    // Only the latest place counts.
    if (!waits) this.#run(() => this.#whenLaid(() => this.#dragOn()));
  }

  release(): void {
    this.#run(() => {
      this.#selecting = false;
      const box = this.#box;
      this.#box = undefined;
      if (box) this.#change((draft) => toggleTodo(draft, box), 'Tick');
      else this.#menus?.show();
    });
  }

  reset(): void {
    this.#settings++;
    this.#laid = null;
    this.#seeking = true;
    this.#sought = -1;
    void this.#set();
  }

  #begin(place: PagePlace, clicks: number, extend: boolean): void {
    this.#pressed = null;
    this.#box = extend ? undefined : this.#boxAt(place);
    if (this.#box) return;
    const at = this.#textAt(place);
    const { anchor } = this.#draft.selection;
    const unit = Math.min(3, clicks);
    this.#pressed = extend
      ? { from: anchor, to: anchor, unit }
      : { ...this.#unitAt(at, unit), unit };
    if (extend) return this.#select(anchor, at);
    this.#select(this.#pressed.from, this.#pressed.to);
  }

  /** Moves one end of the selection to the text nearest to a place in the window. */
  #dragEnd(end: End, x: number, y: number): void {
    const at = this.#session.placeNear(x, y);
    if (!at) return;
    if (!this.#selecting) {
      const { from, to } = ordered(this.#draft);
      const kept = end === 'from' ? to : from;
      this.#pressed = { from: kept, to: kept, unit: 1 };
      this.#selecting = true;
    }
    this.drag(at);
  }

  #dragOn(): void {
    const at = this.#dragged;
    this.#dragged = null;
    if (!at) return;
    if (this.#box !== undefined && this.#boxAt(at) !== this.#box) this.#box = undefined;
    if (!this.#pressed) return;
    const { from, to, unit } = this.#pressed;
    const { document, selection } = this.#draft;
    const reached = this.#unitAt(this.#textAt(at), unit);
    const isBefore =
      ordered({ document, selection: { anchor: from, focus: reached.from } }).from !== from;
    const [anchor, focus] = isBefore ? [to, reached.from] : [from, reached.to];
    if (isSame(anchor, selection.anchor) && isSame(focus, selection.focus)) return;
    this.#select(anchor, focus);
  }

  /** The to-do with its box at a place. */
  #boxAt({ page, x, y }: PagePlace): string | undefined {
    const { width, height } = this.#session.summary!.trim;
    const [atX, atY] = [x * width, y * height];
    return this.#carets[page]?.boxes.find(
      (box) =>
        box.kind === 'todo' &&
        atX > box.x - NEAR &&
        atX < box.x + box.width + NEAR &&
        atY > box.y - NEAR &&
        atY < box.y + box.height + NEAR,
    )?.block;
  }

  #textAt({ page, x, y }: PagePlace): TextPosition {
    const { width, height } = this.#session.summary!.trim;
    const caption = this.#captionAt(page, x * width, y * height);
    if (caption) return caption;
    const at = this.#writable(positionAt(this.#carets, page, x * width, y * height));
    if (at) return at;
    const isAfter = this.#carets
      .slice(0, Math.max(0, page))
      .some((other) => other.lines.length > 0);
    return extreme(this.#draft.document, isAfter ? 1 : -1)!;
  }

  /** The end of the caption of the picture at a place. */
  #captionAt(page: number, x: number, y: number): TextPosition | null {
    const box = this.#carets[page]?.boxes.find(
      (box) =>
        box.kind === 'solid' &&
        x > box.x &&
        x < box.x + box.width &&
        y > box.y &&
        y < box.y + box.height,
    );
    if (!box) return null;
    const { document } = this.#draft;
    const next = document.blocks[indexOf(document, box.block) + 1];
    if (next?.kind !== 'caption' || next.owner !== box.block) return null;
    return { block: next.id, offset: next.text.length };
  }

  /** The place itself, the word there, or the whole block. */
  #unitAt(at: TextPosition, unit: number): { from: TextPosition; to: TextPosition } {
    if (unit < 2) return { from: at, to: at };
    const { text } = textBlock(this.#draft.document, at.block)!;
    const { from, to } = unit === 2 ? wordAt(text, at.offset) : { from: 0, to: text.length };
    return { from: { ...at, offset: from }, to: { ...at, offset: to } };
  }

  /** The nearest place with text that may be changed. */
  #writable(at: TextPosition | null): TextPosition | null {
    if (!at) return null;
    const { document } = this.#draft;
    const block = textBlock(document, at.block);
    if (block) return { ...at, offset: block.text.clear(at.offset, 1) };
    const index = indexOf(document, at.block);
    const before = index < 0 ? null : textFrom(document, index, -1);
    if (before) return { block: before.id, offset: before.text.length };
    const after = textFrom(document, Math.max(0, index), 1);
    return after && { block: after.id, offset: 0 };
  }

  // Changes.

  /** Does it now, or after what is still waiting. */
  #run(act: () => void): void {
    if (this.#queue.length > 0 || !this.#editor) this.#queue.push(act);
    else act();
  }

  #whenLaid(act: () => void): void {
    if (this.#hurried || this.#laid === this.#draft.document) act();
    else this.#queue.unshift(act);
  }

  #catchUp(): void {
    while (this.#queue.length > 0 && this.#editor && this.#laid === this.#draft.document)
      this.#queue.shift()!();
  }

  /** Does at once what waits, with the lines where they were last. */
  #hurry(): void {
    if (!this.#editor) return;
    this.#hurried = true;
    for (let act = this.#queue.shift(); act; act = this.#queue.shift()) act();
    this.#hurried = false;
  }

  #change(operation: (draft: Draft) => Draft, label?: string): void {
    this.#editor!.apply(operation, label);
    this.#wake();
  }

  #become(draft: Draft): void {
    const { document } = this.#draft;
    this.#draft = draft;
    this.#goalX = undefined;
    this.#untouched = false;
    this.#seeking = true;
    this.#sought = -1;
    if (document !== draft.document) this.#restart();
    this.#wake();
    // A caption without words has a line only as long as the caret is in it.
    const { focus } = draft.selection;
    const isOpen = this.#begun === undefined || this.#begun === focus.block;
    if (this.#laid === draft.document && !(isOpen && caretAt(this.#carets, focus)))
      this.#laid = null;
    if (this.#laid !== draft.document) void this.#set();
    this.dispatchEvent(new Event('change'));
  }

  #select(anchor: TextPosition, focus: TextPosition): void {
    this.#change(({ document }) => ({ document, selection: { anchor, focus } }));
  }

  // Keys.

  /** What depends on the pages is answered here, and what changes blocks, as not all of that can be saved. */
  #key(event: KeyboardEvent): boolean {
    if (event.isComposing || event.keyCode === 229 || this.#editor?.composing) return false;
    const { key, shiftKey, altKey } = event;
    const command = APPLE ? event.metaKey : event.ctrlKey;
    const waits = this.#queue.length > 0 || !this.#editor;
    if (this.#menus?.key(event)) return true;
    if (key === 'Escape' && this.#menus?.open) return false;
    if (key === 'Escape' && !this.#editor) {
      this.#options.onExit?.();
      return true;
    }
    const act = this.#actionOf(key, shiftKey, altKey, command);
    if (act) this.#run(act);
    // The field takes letters itself, or tells of them when they have to wait.
    else if (waits && (command || key.length > 1) && !MODIFIERS.test(key) && this.#editor)
      this.#queue.push(() => this.#editor!.press(event));
    else return false;
    return true;
  }

  #actionOf(
    key: string,
    extend: boolean,
    alt: boolean,
    command: boolean,
  ): (() => void) | undefined {
    const byWord = APPLE ? alt : command;
    const line = (move: CaretMove) => () => this.#whenLaid(() => this.#moveByLine(move, extend));
    switch (key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const direction = key === 'ArrowLeft' ? -1 : 1;
        if (APPLE && command) return line(direction < 0 ? 'lineStart' : 'lineEnd');
        return () => this.#move(direction, byWord ? 'word' : 'character', extend);
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        const direction = key === 'ArrowUp' ? -1 : 1;
        if (APPLE && command) return () => this.#moveToExtreme(direction, extend);
        if (byWord) return () => this.#move(direction, 'block', extend);
        return line(direction < 0 ? 'up' : 'down');
      }
      case 'Home':
        return command ? () => this.#moveToExtreme(-1, extend) : line('lineStart');
      case 'End':
        return command ? () => this.#moveToExtreme(1, extend) : line('lineEnd');
      case 'PageUp':
        return () => this.#whenLaid(() => this.#moveByPage(-1, extend));
      case 'PageDown':
        return () => this.#whenLaid(() => this.#moveByPage(1, extend));
      case 'Escape':
        return () => this.#options.onExit?.();
      case 'Tab':
        if (alt || command || !takesTab(this.#draft)) return undefined;
        return () => this.#change((draft) => tab(draft, extend ? -1 : 1), 'Move');
      case 'Enter':
        if (alt) return undefined;
        if (command) return () => this.#change(goOn, 'Tick');
        return () => this.#change(extend ? breakLine : splitBlock, 'New line');
      case 'Backspace':
      case 'Delete':
        return this.#removal(key === 'Backspace' ? -1 : 1, byWord, APPLE && command);
    }
    if (!command || alt) return undefined;
    switch (key.toLowerCase()) {
      case 'z':
        return () => (extend ? this.redo() : this.undo());
      case 'y':
        return () => this.redo();
      case 'a':
        return () => this.#selectAll();
    }
    return undefined;
  }

  /** What stands by itself first, and then the text without the title. */
  #selectAll(): void {
    const { document, selection } = this.#draft;
    const { anchor, focus } = selection;
    const block = textBlock(document, focus.block)!;
    const [start, end] = [
      { block: block.id, offset: 0 },
      { block: block.id, offset: block.text.length },
    ];
    const isWhole = isSame(anchor, start) && isSame(focus, end);
    if (isPart(block) && !isWhole && block.text.length) return this.#select(start, end);
    const first = textFrom(document, document.blocks[0]?.kind === 'title' ? 1 : 0, 1);
    this.#select(first ? { block: first.id, offset: 0 } : start, extreme(document, 1)!);
  }

  /** Within a block the field does it, as phones expect, unless something waits. */
  #removal(direction: -1 | 1, byWord: boolean, toEdge: boolean): (() => void) | undefined {
    const unit = toEdge ? 'block' : byWord ? 'word' : 'character';
    const act = () => {
      if (direction < 0 && unit === 'character' && this.#editor!.undoShortcut()) return;
      this.#change((draft) => remove(draft, direction, unit), 'Delete');
    };
    const { document, selection } = this.#draft;
    const { text } = textBlock(document, selection.focus.block)!;
    const { offset } = selection.focus;
    const next = offset + direction;
    const atEdge = next < 0 || next > text.length || text.clear(next, direction) !== next;
    const special =
      atEdge ||
      text.text[Math.min(offset, next)] === '\n' ||
      unit !== 'character' ||
      !isCollapsed(selection);
    return special || this.#queue.length > 0 || !this.#editor || this.#editor.canUndoShortcut
      ? act
      : undefined;
  }

  #move(direction: -1 | 1, unit: Unit, extend: boolean): void {
    const { document, selection } = this.#draft;
    if (!extend && !isCollapsed(selection) && unit === 'character') {
      const { from, to } = ordered(this.#draft);
      const edge = direction < 0 ? from : to;
      return this.#select(edge, edge);
    }
    const to = moved(document, selection.focus, direction, unit);
    this.#select(extend ? selection.anchor : to, to);
  }

  #moveToExtreme(direction: -1 | 1, extend: boolean): void {
    const to = extreme(this.#draft.document, direction)!;
    this.#select(extend ? this.#draft.selection.anchor : to, to);
  }

  #moveByLine(move: CaretMove, extend: boolean): void {
    const { selection, document } = this.#draft;
    const upright = move === 'up' || move === 'down';
    let next = moveCaret(this.#carets, selection.focus, move, upright ? this.#goalX : undefined);
    // Text that may not be changed is stepped over.
    while (next && upright && !textBlock(document, next.position.block))
      next = moveCaret(this.#carets, next.position, move, next.goalX);
    if (!next) return upright ? this.#moveToExtreme(move === 'up' ? -1 : 1, extend) : undefined;
    const at = next.position;
    this.#select(extend ? selection.anchor : at, at);
    if (upright) this.#goalX = next.goalX;
  }

  /** To the same height of the next page with text on it. */
  #moveByPage(direction: -1 | 1, extend: boolean): void {
    const { selection } = this.#draft;
    const from = caretAt(this.#carets, selection.focus);
    if (!from) return;
    for (let page = from.page + direction; this.#carets[page]; page += direction) {
      const x = from.x + this.#carets[page]!.left - this.#carets[from.page]!.left;
      const at = this.#writable(positionAt(this.#carets, page, x, from.top + from.height / 2));
      if (at) return this.#select(extend ? selection.anchor : at, at);
    }
    this.#moveToExtreme(direction, extend);
  }

  // Setting and showing.

  /** Sets the text until the pages are those of the latest document. */
  #set(): Promise<void> {
    const run = async () => {
      while (this.#laid !== this.#draft.document && !this.#closed) {
        const { document, selection } = this.#draft;
        const { block } = selection.focus;
        const setting = this.#settings;
        try {
          await this.#session.setText(bookOf(document), block);
        } catch (error) {
          // A session that has been disposed of sets nothing more.
          if (!this.#closed) throw error;
        }
        if (this.#closed) return;
        if (setting !== this.#settings) continue;
        this.#carets = this.#session.carets;
        this.#laid = document;
        const written = textBlock(document, block);
        this.#begun = written?.kind === 'caption' && !written.text.length ? block : undefined;
        if (this.#untouched) this.#standInView();
        this.#catchUp();
        this.#showCaret();
      }
    };
    this.#setting ??= run().finally(() => (this.#setting = null));
    return this.#setting;
  }

  /** Begins after the last words that the reader sees, rather than turning away from them. */
  #standInView(): void {
    this.#untouched = false;
    const { width, height } = this.#session.summary!.trim;
    for (let page = this.#carets.length - 1; page >= 0; page--) {
      if (!this.#session.shows(page)) continue;
      const at = this.#writable(positionAt(this.#carets, page, width, height));
      if (!at || at.block === TITLE_ID || caretAt(this.#carets, at)?.page !== page) continue;
      const draft = { document: this.#draft.document, selection: { anchor: at, focus: at } };
      if (this.#editor) this.#editor.apply(() => draft);
      else this.#draft = draft;
      return;
    }
    this.#seeking = true;
  }

  readonly #onScene = (): void => this.#showCaret();

  #anchorOf(position: number): Anchor | null {
    if (this.#closed || this.#selecting || this.#laid !== this.#draft.document) return null;
    const place = caretAt(this.#carets, this.#editor!.placeOf(position));
    if (!place || !this.#session.shows(place.page)) return null;
    const { width, height } = this.#session.summary!.trim;
    const at = { page: place.page, x: place.x / width, y: place.top / height };
    const top = this.#session.placeInWindow(at);
    const foot = this.#session.placeInWindow({ ...at, y: (place.top + place.height) / height });
    return top && foot && { x: top.x, top: top.y, bottom: foot.y };
  }

  /** Draws caret and selection, and turns to the page of the caret if it is wanted there. */
  #showCaret(): void {
    if (this.#closed || this.#laid !== this.#draft.document) return;
    this.#menus?.show();
    const { selection } = this.#draft;
    const session = this.#session;
    const place = caretAt(this.#carets, selection.focus);
    if (!place) return;
    if (this.#seeking) {
      if (session.shows(place.page)) this.#seeking = false;
      else if (this.#sought !== place.page) {
        this.#sought = place.page;
        session.goToPage(place.page);
      }
    }
    const { width, height } = session.summary!.trim;
    const inShares = (x: number, y: number, w: number, h: number): PageRect => ({
      x: x / width,
      y: y / height,
      width: w / width,
      height: h / height,
    });
    if (isCollapsed(selection)) {
      const shown = this.#lit && session.shows(place.page);
      const stroke = inShares(place.x - CARET / 2, place.top, CARET, place.height);
      session.setMarks(shown ? [{ page: place.page, caret: stroke, selection: [] }] : []);
    } else {
      const marks = new Map<number, PageRect[]>();
      const { anchor, focus } = selection;
      for (const { page, x, y, width, height } of rangeRects(this.#carets, anchor, focus)) {
        if (!session.shows(page)) continue;
        if (!marks.has(page)) marks.set(page, []);
        marks.get(page)!.push(inShares(x, y, width, height));
      }
      session.setMarks(Array.from(marks, ([page, selection]): PageMarks => ({ page, selection })));
    }
    this.#showHandles();
    const at = { page: place.page, x: place.x / width, y: place.top / height };
    const top = session.placeInWindow(at);
    const foot = session.placeInWindow({ ...at, y: (place.top + place.height) / height });
    if (!top || !foot) return;
    if (this.#editor) this.#editor.place(top.x, top.y);
    else this.#first?.place(top.x, top.y);
    // As it would be if the picture were not shifted.
    this.#foot = foot.y + session.lift;
    this.#keepClear();
  }

  #showHandles(): void {
    if (!this.#handles) return;
    if (!this.#touched || isCollapsed(this.#draft.selection)) return this.#handles.show({});
    const { width, height } = this.#session.summary!.trim;
    const footOf = (at: TextPosition) => {
      const place = caretAt(this.#carets, at);
      if (!place) return null;
      const foot = { x: place.x / width, y: (place.top + place.height) / height };
      return this.#session.placeInWindow({ page: place.page, ...foot });
    };
    const { from, to } = ordered(this.#draft);
    this.#handles.show({ from: footOf(from), to: footOf(to) });
  }

  /** Keeps a keyboard on the screen from covering the line that is written. */
  #keepClear(): void {
    const view = window.visualViewport;
    if (!view || this.#closed) return;
    const covered = window.innerHeight - view.height * view.scale > KEYBOARD;
    const bottom = view.offsetTop + view.height;
    const lift = covered ? Math.max(0, this.#foot + CLEARANCE - bottom) : 0;
    if (Math.abs(lift - this.#lifted) < 1) return;
    this.#lifted = lift;
    this.#session.lift = lift;
  }

  /** Shows the caret, and has it blink from now on if what is typed gets here. */
  #wake(): void {
    clearInterval(this.#blink);
    this.#lit = true;
    this.#showCaret();
    if (this.#closed || !(this.#editor ?? this.#first)?.focused) return;
    this.#blink = setInterval(() => {
      this.#lit = !this.#lit;
      this.#showCaret();
    }, BLINK);
  }

  // Handing over.

  #restart(): void {
    clearTimeout(this.#rest);
    this.#rest = setTimeout(() => this.#handOver(), REST);
  }

  #handOver(isLast = false): void {
    clearTimeout(this.#rest);
    const edits = this.#log.take(this.#written.document, isLast);
    if (edits.length > 0) this.#options.saver?.save(edits);
  }

  /** `isLast` if nothing can be undone after it. */
  #leaveNow(isLast = false): void {
    this.#editor?.flush();
    this.#hurry();
    this.#handOver(isLast);
    this.#options.saver?.flush();
  }
}

const isSame = (a: TextPosition, b: TextPosition): boolean =>
  a.block === b.block && a.offset === b.offset;

const MODIFIERS = /^(Shift|Control|Alt|Meta|CapsLock|Dead|Unidentified|Process)$/;
