import type { Book, BookSaver, InlineStyle, TextKind } from '@turner/core';
import type { PageMarks, PagePlace, PageRect, PageWriter, ReadingSession } from '@turner/reading';
import {
  caretAt,
  type CaretMove,
  moveCaret,
  type PageCarets,
  positionAt,
  rangeRects,
  type TextPosition,
} from '@turner/typeset/carets';
import { htmlFromPieces, piecesFromHtml, piecesFromText, textFromPieces } from './clipboard.ts';
import { bookOf, type Document, documentOf } from './document.ts';
import {
  breakLine,
  caret,
  type Draft,
  extreme,
  indexOf,
  insertPieces,
  insertText,
  isCollapsed,
  marksFor,
  moved,
  ordered,
  remove,
  removeSelected,
  selectedPieces,
  shortcut,
  splitBlock,
  textBlock,
  textFrom,
  toggleKind,
  toggleStyle,
  toggleTodo,
  type Unit,
} from './draft.ts';
import { EditLog } from './edits.ts';
import { History } from './history.ts';
import { wordAt } from './rich-text.ts';
import { TextField } from './text-field.ts';

export interface WriterOptions {
  /** Where changes go. Without one they last as long as the session. */
  saver?: Pick<BookSaver, 'save' | 'flush'>;
  /** The reader has pressed Escape. */
  onExit?: () => void;
  /** What assistive technology calls the field that is written in. */
  label?: string;
  /** Holds the hidden text field; by default the body. A modal dialog has to, or the field could not have the focus. */
  parent?: Node;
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
/** Least room between the line being written and what covers the window below it, px. */
const CLEARANCE = 56;
/** A window that has lost more than this of its height has a keyboard on it, px. */
const KEYBOARD = 80;

const APPLE = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

/**
 * Lets a reader write in the open book of a session: takes what is typed, has the pages set and drawn again, shows the
 * caret and the selection, and turns to the page that the caret goes on to. Typing changes the text at once, whether or
 * not its page can be seen yet, so nothing typed while a page turns is lost. Dispatches `change` when the text, the
 * selection or what `kind` and `styles` say may have changed.
 */
export class Writer extends EventTarget implements PageWriter {
  readonly #session: ReadingSession;
  readonly #options: WriterOptions;
  readonly #field: TextField;
  readonly #log: EditLog;
  readonly #history = new History();
  readonly #abort = new AbortController();
  #draft: Draft;
  #carets: readonly PageCarets[] = [];
  /** The document that `#carets` and the pages are of, or will be when they have been drawn. */
  #laid: Document | null = null;
  /** Goes up when the pages have been set anew, in another type. */
  #settings = 0;
  #setting: Promise<void> | null = null;
  /** What has to wait for the new places of the lines, and everything done after it. */
  readonly #queue: (() => void)[] = [];
  /** There is no time left to wait: the lines are taken to be where they were last. */
  #hurried = false;
  /** Where the caret would like to be on lines long enough, points. */
  #goalX: number | undefined;
  /** The page of the caret is to be brought into view. */
  #seeking = false;
  #sought = -1;
  #untouched = true;
  #shift = false;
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
    this.#log = new EditLog(text);
    this.#field = new TextField(
      options.parent ?? document.body,
      options.label ?? 'Notebook',
      book.meta.language,
      {
        replace: (from, to, text) => this.#replace(from, to, text),
        replaceSelected: (text) => this.#type(text),
        deleteBeyond: (direction) =>
          this.#change((draft) => remove(draft, direction, 'character'), 'deleting'),
        select: (anchor, focus) => {
          const { block } = this.#draft.selection.focus;
          this.#select({ block, offset: anchor }, { block, offset: focus });
        },
        leave: (direction) => this.#move(direction, 'character', false),
        intercept: (event) => this.#intercept(event),
      },
    );

    const listen = { signal: this.#abort.signal };
    const field = this.#field.element;
    field.addEventListener('keydown', (event) => this.#onKey(event), listen);
    field.addEventListener('keyup', (event) => event.stopPropagation(), listen);
    field.addEventListener('copy', (event) => this.#onCopy(event), listen);
    const onCut = (event: ClipboardEvent) => {
      this.#onCopy(event);
      this.#run(() => this.#change(removeSelected, null));
    };
    field.addEventListener('cut', onCut, listen);
    field.addEventListener('paste', (event) => this.#onPaste(event), listen);
    field.addEventListener('focus', () => this.#wake(), listen);
    field.addEventListener('blur', () => this.#wake(), listen);
    const onPointer = (event: PointerEvent) => (this.#shift = event.shiftKey);
    window.addEventListener('pointerdown', onPointer, { ...listen, capture: true });
    window.addEventListener('pagehide', () => this.#leaveNow(), listen);
    const onVisibility = () => document.visibilityState === 'hidden' && this.#leaveNow();
    document.addEventListener('visibilitychange', onVisibility, listen);
    for (const type of ['resize', 'scroll'] as const)
      window.visualViewport?.addEventListener(type, () => this.#keepClear(), listen);

    session.writer = this;
    session.addEventListener('place', this.#onScene);
    session.addEventListener('phase', this.#onScene);
    session.addEventListener('rest', this.#onScene);
    this.focus();
    this.#showField();
    this.#wake();
    void this.#set();
  }

  /** Of the block with the caret. */
  get kind(): TextKind | 'callout' {
    return textBlock(this.#draft.document, this.#draft.selection.focus.block)!.kind;
  }

  /** What text typed now would look like. */
  get styles(): readonly InlineStyle[] {
    return marksFor(this.#draft).styles;
  }

  get canUndo(): boolean {
    return this.#history.canUndo;
  }

  get canRedo(): boolean {
    return this.#history.canRedo;
  }

  /** The book as it has been written. */
  get book(): Book {
    return bookOf(this.#draft.document);
  }

  focus(): void {
    this.#field.focus();
  }

  toggleStyle(style: InlineStyle): void {
    this.focus();
    this.#run(() => this.#change((draft) => toggleStyle(draft, style), null));
  }

  toggleKind(kind: TextKind): void {
    this.focus();
    this.#run(() => this.#change((draft) => toggleKind(draft, kind), null));
  }

  undo(): void {
    this.#run(() => this.#restore(this.#history.undo(this.#draft)));
  }

  redo(): void {
    this.#run(() => this.#restore(this.#history.redo(this.#draft)));
  }

  /** Ends the writing: hands over what was changed and sets the pages as if they had always been so. */
  async close(): Promise<void> {
    if (this.#closed) return;
    // What waited for the pages to be set has its turn first.
    await this.#setting;
    if (this.#closed) return;
    this.dispose();
    await this.#session.setText(this.book);
  }

  /** Ends it at once, for a session about to be disposed of: hands over what was changed and leaves the pages alone. */
  dispose(): void {
    if (this.#closed) return;
    this.#leaveNow();
    this.#closed = true;
    this.#abort.abort();
    clearInterval(this.#blink);
    for (const type of ['place', 'phase', 'rest'] as const)
      this.#session.removeEventListener(type, this.#onScene);
    this.#field.dispose();
    this.#session.lift = 0;
    this.#session.writer = null;
  }

  // For the session.

  takes({ x, page }: PagePlace): boolean {
    return page % 2 === 0 ? x < 1 - FORE_EDGE : x > FORE_EDGE;
  }

  press(at: PagePlace): void {
    // Now, as phones want it, not when the page has been set.
    this.focus();
    const [extend, time] = [this.#shift, performance.now()];
    const { place, count, time: before } = this.#press;
    const near = Math.hypot(at.x - place.x, at.y - place.y) < AGAIN_DISTANCE;
    const again = near && at.page === place.page && time - before < AGAIN_TIME;
    const clicks = again ? count + 1 : 1;
    this.#press = { time, place: at, count: clicks };
    this.#run(() => this.#whenLaid(() => this.#pressed(at, clicks, extend)));
  }

  reset(): void {
    this.#settings++;
    this.#laid = null;
    this.#seeking = true;
    this.#sought = -1;
    void this.#set();
  }

  #pressed({ page, x, y }: PagePlace, clicks: number, extend: boolean): void {
    const { width, height } = this.#session.summary!.trim;
    const [atX, atY] = [x * width, y * height];
    const box = this.#carets[page]?.boxes.find(
      (box) =>
        box.kind === 'todo' &&
        atX > box.x - NEAR &&
        atX < box.x + box.width + NEAR &&
        atY > box.y - NEAR &&
        atY < box.y + box.height + NEAR,
    );
    if (box) return this.#change((draft) => toggleTodo(draft, box.block), null);
    const { document } = this.#draft;
    const at = this.#writable(positionAt(this.#carets, page, atX, atY)) ?? extreme(document, 1)!;
    if (extend) return this.#select(this.#draft.selection.anchor, at);
    if (clicks < 2) return this.#select(at, at);
    const { text } = textBlock(document, at.block)!;
    const { from, to } = clicks === 2 ? wordAt(text, at.offset) : { from: 0, to: text.length };
    this.#select({ block: at.block, offset: from }, { block: at.block, offset: to });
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
    if (this.#queue.length > 0) this.#queue.push(act);
    else act();
  }

  #whenLaid(act: () => void): void {
    if (this.#hurried || this.#laid === this.#draft.document) act();
    else this.#queue.unshift(act);
  }

  /** `group` names changes that are undone together if they follow each other closely. */
  #change(operation: (draft: Draft) => Draft, group: string | null, atWordStart = false): void {
    const before = this.#draft;
    const after = operation(before);
    if (after === before) return this.#showField();
    if (after.document !== before.document) {
      this.#history.record(before, group, performance.now(), atWordStart);
      this.#restart();
    } else this.#history.separate();
    this.#become(after);
  }

  #restore(draft: Draft | null): void {
    if (!draft) return;
    this.#restart();
    this.#become(draft);
  }

  #become(draft: Draft): void {
    this.#draft = draft;
    this.#goalX = undefined;
    this.#untouched = false;
    this.#seeking = true;
    this.#sought = -1;
    this.#showField();
    this.#wake();
    if (this.#laid !== draft.document) void this.#set();
    this.dispatchEvent(new Event('change'));
  }

  #select(anchor: TextPosition, focus: TextPosition): void {
    this.#history.separate();
    this.#become({ document: this.#draft.document, selection: { anchor, focus } });
  }

  #replace(from: number, to: number, typed: string): void {
    const { selection, document } = this.#draft;
    const { block, offset } = selection.focus;
    const { text } = textBlock(document, block)!;
    // A keyboard knows nothing of mentions: what touches one takes all of it.
    const [begin, end] = from < to ? [text.clear(from, -1), text.clear(to, 1)] : [from, to];
    // With nothing replaced, the marks chosen for what is typed next still hold.
    if (!isCollapsed(selection) || begin !== end || begin !== offset)
      this.#draft = {
        document,
        selection: { anchor: { block, offset: begin }, focus: { block, offset: end } },
      };
    this.#type(typed);
  }

  /** Puts text in place of what is selected. */
  #type(text: string): void {
    if (text === '\n') return this.#change(splitBlock, null);
    if (text.includes('\n'))
      return this.#change((draft) => insertPieces(draft, piecesFromText(text)), null);
    if (!text) return this.#change(removeSelected, 'deleting');
    const { focus } = this.#draft.selection;
    const before = textBlock(this.#draft.document, focus.block)!.text.text[focus.offset - 1];
    this.#change((draft) => insertText(draft, text), 'typing', before === ' ');
    if (text !== ' ' || this.#field.composing) return;
    const turned = shortcut(this.#draft);
    if (turned) this.#change(() => turned, null);
  }

  // Keys and the like.

  #intercept(event: InputEvent): boolean {
    if (this.#field.composing) return false;
    const act = this.#insteadOf(event);
    if (act && event.cancelable) this.#run(act);
    return act !== undefined;
  }

  /** What to do in place of what the field would; for the rest, the field tells what has come of it. */
  #insteadOf({ inputType, data, cancelable }: InputEvent): (() => void) | undefined {
    if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') {
      // A text field calls both a line break.
      const operation = this.#shift ? breakLine : splitBlock;
      return () => this.#change(operation, null);
    }
    if (inputType === 'historyUndo') return () => this.undo();
    if (inputType === 'historyRedo') return () => this.redo();
    if (inputType === 'insertFromDrop') return () => {};
    const removal = REMOVALS[inputType];
    if (removal && cancelable)
      return () => this.#change((draft) => remove(draft, ...removal), 'deleting');
    if (inputType === 'insertText' && data && this.#queue.length > 0) return () => this.#type(data);
    return undefined;
  }

  #onKey(event: KeyboardEvent): void {
    event.stopPropagation();
    this.#shift = event.shiftKey;
    if (event.isComposing || event.keyCode === 229) return;
    const command = APPLE ? event.metaKey : event.ctrlKey;
    const act = this.#actionOf(event.key, event.shiftKey, event.altKey, command);
    if (!act) return;
    event.preventDefault();
    this.#run(act);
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
      case 'Enter': {
        const { block } = this.#draft.selection.focus;
        return command ? () => this.#change((draft) => toggleTodo(draft, block), null) : undefined;
      }
    }
    if (!command || alt) return undefined;
    switch (key.toLowerCase()) {
      case 'z':
        return () => (extend ? this.redo() : this.undo());
      case 'y':
        return () => this.redo();
      case 'b':
        return () => this.toggleStyle('bold');
      case 'i':
        return () => this.toggleStyle('italic');
      case 'u':
        return () => this.toggleStyle('underline');
      case 'e':
        return () => this.toggleStyle('code');
      case 'a':
        return () => {
          const { document } = this.#draft;
          this.#select(extreme(document, -1)!, extreme(document, 1)!);
        };
    }
    return undefined;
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

  #onCopy(event: ClipboardEvent): void {
    event.preventDefault();
    const pieces = selectedPieces(this.#draft);
    if (!pieces.length) return;
    event.clipboardData?.setData('text/plain', textFromPieces(pieces));
    event.clipboardData?.setData('text/html', htmlFromPieces(pieces));
  }

  #onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const html = event.clipboardData?.getData('text/html') ?? '';
    this.#run(() => {
      const address = /^(https?|mailto):\S+$/i.exec(text.trim())?.[0];
      const selected = address ? selectedPieces(this.#draft) : [];
      if (address && selected.length === 1) {
        const words = selected[0]!.text.linked(address);
        return this.#change((draft) => insertText(draft, words), null);
      }
      const pieces = html ? piecesFromHtml(html) : piecesFromText(text);
      const [only] = pieces;
      // Plain words are to look like those around them.
      if (pieces.length === 1 && only!.kind === 'paragraph' && only!.text.isPlain)
        return this.#change((draft) => insertText(draft, only!.text.text), null);
      this.#change((draft) => insertPieces(draft, pieces), null);
    });
  }

  // Setting and showing.

  /** Sets the text until the pages are those of the latest document. */
  #set(): Promise<void> {
    const run = async () => {
      while (this.#laid !== this.#draft.document && !this.#closed) {
        const { document, selection } = this.#draft;
        const { block } = selection.focus;
        const setting = this.#settings;
        await this.#session.setText(bookOf(document), block);
        if (this.#closed) return;
        if (setting !== this.#settings) continue;
        this.#carets = this.#session.carets;
        this.#laid = document;
        if (this.#untouched) this.#standInView();
        while (this.#queue.length > 0 && this.#laid === this.#draft.document)
          this.#queue.shift()!();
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
      if (!at || caretAt(this.#carets, at)?.page !== page) continue;
      this.#draft = { document: this.#draft.document, selection: { anchor: at, focus: at } };
      return this.#showField();
    }
    this.#seeking = true;
  }

  readonly #onScene = (): void => this.#showCaret();

  #showField(): void {
    const { document, selection } = this.#draft;
    const { anchor, focus } = selection;
    if (anchor.block === focus.block) {
      const { text } = textBlock(document, focus.block)!.text;
      this.#field.show({ text, anchor: anchor.offset, focus: focus.offset, whole: false });
      return;
    }
    const text = textFromPieces(selectedPieces(this.#draft));
    this.#field.show({ text, anchor: 0, focus: text.length, whole: true });
  }

  /** Draws caret and selection, and turns to the page of the caret if it is wanted there. */
  #showCaret(): void {
    if (this.#closed || this.#laid !== this.#draft.document) return;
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
    const at = { page: place.page, x: place.x / width, y: place.top / height };
    const top = session.placeInWindow(at);
    const foot = session.placeInWindow({ ...at, y: (place.top + place.height) / height });
    if (!top || !foot) return;
    this.#field.place(top.x, top.y, foot.y - top.y);
    // As it would be if the picture were not shifted.
    this.#foot = foot.y + session.lift;
    this.#keepClear();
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
    if (this.#closed || !this.#field.focused) return;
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

  #handOver(): void {
    clearTimeout(this.#rest);
    const edits = this.#log.take(this.#draft.document);
    if (edits.length > 0) this.#options.saver?.save(edits);
  }

  #leaveNow(): void {
    this.#hurried = true;
    for (let act = this.#queue.shift(); act; act = this.#queue.shift()) act();
    this.#hurried = false;
    this.#handOver();
    this.#options.saver?.flush();
  }
}

const REMOVALS: Partial<Record<string, [-1 | 1, Unit]>> = {
  deleteContentBackward: [-1, 'character'],
  deleteContentForward: [1, 'character'],
  deleteWordBackward: [-1, 'word'],
  deleteWordForward: [1, 'word'],
  deleteSoftLineBackward: [-1, 'block'],
  deleteSoftLineForward: [1, 'block'],
  deleteHardLineBackward: [-1, 'block'],
  deleteHardLineForward: [1, 'block'],
};
