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
  goOnBelow,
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
import { loadEngine } from './load-engine.ts';
import { wordAt } from './rich-text.ts';

export interface WriterOptions {
  /** Where changes go. Without one they last as long as the session. */
  saver?: Pick<BookSaver, 'save' | 'flush'>;
  /** The caret has come, by a press on the text or because the field got the focus. */
  onEnter?: () => void;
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
/** Nothing waits longer than this to be handed over, whatever else is slow, ms. */
const PATIENCE = 5000;
/** But the editor is given longer to come, as only with it do an Enter or a dash do all that they can. */
const EDITOR_PATIENCE = 15000;
/** A layout that fails is asked for again so many times, each a little later, ms. */
const AGAIN = { times: 5, after: 150 };
/** The caret is shown and hidden for so long, ms. */
const BLINK = 530;
/** Clicks closer together than this count as one gesture, ms and shares of a page. */
const AGAIN_TIME = 450;
const AGAIN_DISTANCE = 0.02;
/** Width of the caret, points. */
const CARET = 1.1;
/** A press this far below the last line is one for a new paragraph: a share of the height of that line. */
const BELOW = 0.6;
/** Room for error around the box of a to-do, points. */
const NEAR = 4;
/**
 * The strip along the fore-edge, from head to foot, that takes the page: so much of the margin, which leaves room to
 * point before the first letter of a line, but at least so wide in the window, px. A share of the page while that lies
 * where it cannot be measured.
 */
const STRIP = { margin: 0.88, least: 44, share: 0.14 };
/** So do its corners, which are empty: shares of its width and height. */
const CORNER = { width: 0.14, height: 0.08 };
/** Least room between the line being written and what covers the window below it, px. */
const CLEARANCE = 56;
/** A window that has lost more than this of its height has a keyboard on it, px. */
const KEYBOARD = 80;

const APPLE = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

interface Waiting {
  act: () => void;
  /** Not before the pages are those of the latest text. */
  afterLayout?: boolean;
  /** Instead of `act` if there is no editor. */
  plainly?: () => void;
  /** It may change the text. */
  writes?: boolean;
}

/**
 * Lets a reader write in the open book of a session: has the pages set and drawn again as the text changes, shows the
 * caret and the selection, and turns to the page that the caret goes on to. The text is held by an editor that nobody
 * sees and that is loaded for the first writing, or by `prepare`. Typing changes it at once, whether or not its page can
 * be seen yet, so nothing typed while a page turns is lost. Only what goes by the lines, such as an arrow up, waits for
 * them, with what comes after it. Until the editor is there a plain field takes the letters.
 *
 * It takes the presses on the text for as long as it exists. There is a caret, and it is `active`, from a press or
 * `begin` until `rest`; without one, nothing shows that the pages can be written on but the pointer.
 *
 * Dispatches `change` when the text, the selection or what `kind` and `styles` say may have changed.
 */
export class Writer extends EventTarget implements PageWriter {
  readonly #session: ReadingSession;
  readonly #options: WriterOptions;
  readonly #parent: Node;
  readonly #label: string;
  readonly #opened: Document;
  readonly #log: EditLog;
  /** The blocks as they were handed over last. */
  #handed: Document['blocks'];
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
  /** The title is in two places, on its page and over a text without a name. Whether the caret is in the latter. */
  #atHead = true;
  #awake = false;
  #loading: Promise<void> | null = null;
  /** What the first press or `begin` asks for, until the places of the lines are known. */
  #entering: (() => void) | null = null;
  /** The last paragraph, if a press has made it. The book does not have it before there is something in it. */
  #trial: string | undefined;
  /** The caption without words that the pages have a line for. */
  #begun: string | undefined;
  /** Goes up when the pages have been set anew, in another type. */
  #settings = 0;
  #setting: Promise<void> | null = null;
  /** What has to wait for the editor or the new places of the lines, and everything done after it. */
  readonly #queue: Waiting[] = [];
  /** What was in the queue is being done, and what that leads to is done at once. */
  #draining = false;
  /** There is no time left to wait: the lines are taken to be where they were last. */
  #hurried = false;
  /** Where the caret would like to be on lines long enough, points. */
  #goalX: number | undefined;
  /** The page of the caret is to be brought into view. */
  #seeking = false;
  #sought = -1;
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
  /** Since when something has been waiting to be handed over. */
  #since: number | undefined;
  /** Lower end of the caret in the window, and how far the picture has been shifted for it, px. */
  #foot = 0;
  #lifted = 0;
  #closed = false;

  /** `book` is the text of the session. */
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
    this.#handed = text.blocks;
    this.#parent = options.parent ?? document.body;
    this.#label = options.label ?? 'Notebook';
    this.#first = new FirstField(this.#parent, this.#label, book.meta.language, (event) =>
      this.#key(event),
    );
    const listen = { signal: this.#abort.signal };
    for (const type of ['focus', 'blur'] as const)
      this.#first.element.addEventListener(type, () => this.#onFocus(), listen);
    this.#first.element.addEventListener('input', () => this.#touch(), listen);
    window.addEventListener('pagehide', () => this.#leaveNow(true), listen);
    const onVisibility = () => document.visibilityState === 'hidden' && this.#leaveNow();
    document.addEventListener('visibilitychange', onVisibility, listen);
    for (const type of ['resize', 'scroll'] as const)
      window.visualViewport?.addEventListener(type, () => this.#keepClear(), listen);

    session.writer = this;
    session.addEventListener('place', this.#onScene);
    session.addEventListener('phase', this.#onScene);
    session.addEventListener('rest', this.#onScene);
    session.addEventListener('hold', this.#onHold);
  }

  /** Makes everything ready for the first press, so that nothing has to be waited for then. For idle time. */
  prepare(): Promise<void> {
    this.#loading ??= this.#load().catch((error: unknown) => {
      this.#loading = null;
      // Without the editor there is no writing. What was typed so far is kept.
      reportError(error);
      if (this.#closed) return;
      this.#leaveNow();
      if (this.#awake) this.#options.onExit?.();
    });
    return this.#loading;
  }

  /** Whether there is a caret. */
  get active(): boolean {
    return this.#awake;
  }

  /**
   * Shows the caret in the pages in view: where it was, or after the last words there. Call it in the handler of a key or
   * a click, or phones will not show a keyboard.
   */
  begin(): void {
    if (this.#awake) return this.focus();
    this.#enter();
    this.#whenEntered(() => this.#standInView());
  }

  /** Takes the caret away and hands over what was changed. */
  rest(): void {
    if (!this.#awake) return;
    this.#awake = false;
    if (!this.#hasWaiting) this.#entering = null;
    clearInterval(this.#blink);
    this.#first?.blur();
    this.#editor?.flush();
    this.#editor?.blur();
    this.#hurry();
    if (this.#editor) this.#tidy();
    this.#selecting = false;
    this.#seeking = false;
    this.#menus?.show();
    this.#handles?.show({});
    this.#session.setMarks([]);
    this.#lifted = 0;
    this.#session.lift = 0;
    // What was typed before the editor has come is handed over as soon as it has.
    if (!this.#editor) return;
    this.#handOver();
    this.#options.saver?.flush();
  }

  #settle(): void {
    this.#hurry();
    this.#tidy();
    this.#handOver();
    this.#options.saver?.flush();
  }

  /** The title, if it was wiped out, is what it was, and no paragraph is left that nobody has written in. */
  #tidy(): void {
    this.#dropTrial();
    this.#editor?.apply((draft) => {
      const document = withTitle(draft.document, this.#opened);
      if (document === draft.document) return draft;
      const { block } = draft.selection.focus;
      return { document, selection: block === TITLE_ID ? caret(block, 0) : draft.selection };
    });
    // The line of a caption without words is there for the caret.
    if (this.#begun === undefined) return;
    this.#laid = null;
    void this.#set();
  }

  /** From here on there is a caret, though it may have to wait for its place. */
  #enter(): void {
    if (this.#awake) return;
    this.#awake = true;
    this.#seeking = false;
    this.focus();
    void this.#set();
    void this.prepare();
    this.#options.onEnter?.();
  }

  /** Does it at once if the places of the lines are known, and otherwise before anything that was typed. */
  #whenEntered(act: () => void): void {
    if (this.#editor || this.#hasWaiting) this.#run(() => this.#whenLaid(act));
    else if (this.#laid === this.#draft.document) act();
    else this.#entering = act;
  }

  /** Somebody may also have come to the field without a pointer. */
  #onFocus(): void {
    if (!this.#awake && !this.#closed && (this.#editor ?? this.#first)?.focused) this.begin();
    else if (!this.#entering) this.#wake();
  }

  async #load(): Promise<void> {
    const { Editor, Handles, Menus } = await loadEngine();
    const first = this.#first;
    // Pages that are still to be painted come first, unless somebody waits for the caret.
    if (!this.#awake && !this.#hasWaiting)
      await this.#session.prepareText(bookOf(this.#draft.document)).catch(() => {});
    void this.#set();
    // The place for what has been typed is known only then. It is safe where it is.
    do {
      while (this.#entering) await this.#set();
      await first?.resting;
    } while (this.#entering && !this.#closed);
    if (this.#closed || !first) return;
    const editor = new Editor(this.#parent, this.#draft, this.#label, {
      changed: (draft) => this.#become(draft),
      key: (event) => this.#key(event),
      isWaiting: () => this.#isWaiting,
      run: (act) => this.#run(act, { writes: true }),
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
      field.addEventListener(type, () => this.#onFocus(), listen);
    this.#pocket();
    this.#first = null;
    if (first.focused) editor.focus();
    first.dispose();
    this.#catchUp();
    this.#wake();
    this.dispatchEvent(new Event('change'));
    if (this.#laid !== this.#draft.document) void this.#set();
    // Somebody has written and gone on before it came.
    if (!this.#awake) this.#settle();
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
    return bookOf(this.#real(this.#draft.document));
  }

  /** Whether something has been written that is still to be handed over. */
  get pending(): boolean {
    if (this.#first?.text || this.#queue.some(({ writes }) => writes)) return true;
    const { blocks } = this.#real(this.#draft.document);
    return blocks.length !== this.#handed.length || blocks.some((b, i) => b !== this.#handed[i]);
  }

  focus(): void {
    if (this.#editor) this.#editor.focus();
    else this.#first?.focus();
  }

  toggleStyle(style: InlineStyle): void {
    this.focus();
    this.#run(() => this.#editor?.toggle(style));
  }

  toggleKind(kind: BlockKind | 'code'): void {
    this.focus();
    this.#run(() => this.#change((draft) => toggleKind(draft, kind), 'Turn into'));
  }

  undo(): void {
    this.#run(() => this.#editor?.undo());
  }

  redo(): void {
    this.#run(() => this.#editor?.redo());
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
    this.#finish();
    const { document, selection } = this.#draft;
    this.#draft = { document: withTitle(this.#real(document), this.#opened), selection };
    this.#leaveNow(true);
    this.#closed = true;
    this.#awake = false;
    this.#abort.abort();
    clearInterval(this.#blink);
    for (const type of ['place', 'phase', 'rest'] as const)
      this.#session.removeEventListener(type, this.#onScene);
    this.#session.removeEventListener('hold', this.#onHold);
    this.#menus?.dispose();
    this.#handles?.dispose();
    this.#editor?.dispose();
    this.#first?.dispose();
    this.#first = null;
    this.#session.lift = 0;
    this.#session.writer = null;
  }

  /** Has everything that was typed in the draft. */
  #finish(): void {
    this.#editor?.flush();
    if (this.#editor) return this.#hurry();
    // The editor has not come in time.
    this.#hurried = this.#draining = true;
    const enter = this.#entering;
    this.#entering = null;
    enter?.();
    this.#pocket(true);
    for (const { act, plainly = act } of this.#queue.splice(0)) attempt(plainly);
    this.#hurried = this.#draining = false;
  }

  // For the session.

  takes(at: PagePlace): boolean {
    const { x, y, page } = at;
    const inward = page % 2 === 0 ? 1 - x : x;
    if (Math.min(y, 1 - y) < CORNER.height && inward < CORNER.width) return false;
    // Contents and the like, which come before the text.
    const here = this.#carets[page];
    if (here && !here.lines.length && page < this.#carets.length - 1) {
      const isBefore = this.#carets.slice(page).some(({ lines }) => lines.length > 0);
      if (isBefore) return false;
    }
    return inward > this.#stripOf(page) || this.#isOnLetters(at);
  }

  /** Whether a press there does something else than to place the caret: it ticks a to-do. */
  isBox(at: PagePlace): boolean {
    return this.#boxAt(at) !== undefined;
  }

  /** Width of the strip that takes the page, as a share of it. */
  #stripOf(page: number): number {
    const { width } = this.#session.summary?.trim ?? {};
    // On the left the text begins at the outer margin.
    const outer = this.#carets.find((_, i) => i % 2 === 1)?.left;
    const margin = width && outer ? (outer / width) * STRIP.margin : STRIP.share;
    const [left, right] = [0, 1].map((x) => this.#session.placeInWindow({ page, x, y: 0.5 }));
    if (!left || !right) return margin;
    return Math.max(margin, STRIP.least / Math.hypot(right.x - left.x, right.y - left.y));
  }

  /** Lines may reach into the strip where the reader wants narrow margins. */
  #isOnLetters({ page, x, y }: PagePlace): boolean {
    const { width, height } = this.#session.summary?.trim ?? { width: 0, height: 0 };
    const [atX, atY] = [x * width, y * height];
    const lines = this.#carets[page]?.lines ?? [];
    return lines.some(({ top, height, xs }) => {
      if (atY < top || atY > top + height || xs.length < 2) return false;
      return atX >= Math.min(...xs) && atX <= Math.max(...xs);
    });
  }

  press(at: PagePlace, { extend, touch, held, time }: TextPress): void {
    if (!this.#awake && !held) {
      this.#box = this.#boxAt(at);
      this.#pressed = null;
      if (this.#box) return void this.prepare();
    }
    // Now, as phones want it, not when the page has been set.
    if (this.#awake) this.focus();
    else this.#enter();
    const { place, count, time: before } = this.#press;
    const near = Math.hypot(at.x - place.x, at.y - place.y) < AGAIN_DISTANCE;
    const again = near && at.page === place.page && time - before < AGAIN_TIME;
    const clicks = again || held ? count + 1 : 1;
    this.#press = { time, place: at, count: held ? 2 : clicks };
    this.#dragged = null;
    this.#selecting = true;
    this.#touched = touch;
    this.#whenEntered(() => this.#begin(at, held ? 2 : clicks, extend));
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
    if (!extend && clicks === 1 && this.#isBelow(place)) {
      const below = goOnBelow(this.#draft);
      if (below) return this.#tryBelow(below);
    }
    const at = this.#textAt(place);
    const { anchor } = this.#draft.selection;
    const unit = Math.min(3, clicks);
    this.#pressed = extend
      ? { from: anchor, to: anchor, unit }
      : { ...this.#unitAt(at, unit), unit };
    if (extend) return this.#select(anchor, at);
    this.#select(this.#pressed.from, this.#pressed.to);
  }

  /** Whether a place is well below everything that has been written. */
  #isBelow({ page, y }: PagePlace): boolean {
    const last = this.#carets.findLastIndex(({ lines, boxes }) => lines.length + boxes.length > 0);
    if (last < 0) return false;
    if (page !== last) return page > last;
    const { lines, boxes } = this.#carets[last]!;
    const foot = Math.max(
      ...lines.map(({ top, height }) => top + height),
      ...boxes.map(({ y, height }) => y + height),
    );
    const { height } = lines.at(-1) ?? { height: 0 };
    return y * this.#session.summary!.trim.height > foot + BELOW * height;
  }

  /** With the caret in a new paragraph, which goes again if nothing is written there. */
  #tryBelow(below: Draft): void {
    const { focus } = below.selection;
    this.#trial = focus.block;
    this.#pressed = { from: focus, to: focus, unit: 1 };
    this.#change(() => below, null);
  }

  /** Without the paragraph that so far is nothing but a place for the caret. */
  #real(document: Document): Document {
    const last = document.blocks.at(-1);
    const isTrial = last?.id === this.#trial && last?.kind === 'paragraph' && !last.text.length;
    return isTrial ? { ...document, blocks: document.blocks.slice(0, -1) } : document;
  }

  #dropTrial(): void {
    const { document, selection } = this.#draft;
    const real = this.#real(document);
    if (real === document) return;
    const isIn = (at: TextPosition) => at.block === this.#trial;
    const before = textFrom(document, document.blocks.length - 2, -1);
    if (!before) return;
    const end = caret(before.id, before.text.length);
    const stays = !isIn(selection.anchor) && !isIn(selection.focus);
    this.#change(() => ({ document: real, selection: stays ? selection : end }), null);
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
    const { width, height } = this.#session.summary?.trim ?? { width: 0, height: 0 };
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
    if (this.#carets.length === 0) return extreme(this.#draft.document, 1)!;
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

  get #hasWaiting(): boolean {
    return this.#queue.length > 0 || Boolean(this.#first?.text);
  }

  /** Whether what is done now has to go behind something else. */
  get #isWaiting(): boolean {
    return !this.#draining && (this.#queue.length > 0 || !this.#editor);
  }

  /** Does it now, or after what is still waiting. */
  #run(act: () => void, more?: Omit<Waiting, 'act'>): void {
    if (!this.#isWaiting) return act();
    this.#pocket();
    this.#queue.push({ act, ...more });
    if (more?.writes) this.#touch();
  }

  /** Puts what is in the first field behind what waits already, as what comes next goes behind that. */
  #pocket(isLast = false): void {
    const text = this.#first?.take(isLast);
    if (!text) return;
    const plainly = () => {
      const [begun = '', ...lines] = text.split('\n');
      const goOn = (draft: Draft, line: string) => (line ? insertText(draft, line) : draft);
      this.#change((draft) =>
        lines.reduce((before, line) => goOn(splitBlock(before), line), goOn(draft, begun)),
      );
    };
    this.#queue.push({ act: () => this.#type(text), plainly, writes: true });
  }

  /** As if the keys were pressed one after the other. */
  #type(text: string): void {
    const editor = this.#editor!;
    for (const character of text)
      if (character === '\n') editor.press(new KeyboardEvent('keydown', { key: 'Enter' }));
      else editor.type(character);
  }

  #whenLaid(act: () => void): void {
    if (this.#hurried || this.#laid === this.#draft.document) act();
    else {
      this.#queue.unshift({ act, afterLayout: true });
      this.#restart();
    }
  }

  /** Does what need not wait any longer. */
  #catchUp(): void {
    if (this.#draining || !this.#editor) return;
    this.#draining = true;
    for (let next = this.#queue[0]; next; next = this.#queue[0]) {
      const isLaid = this.#hurried || this.#laid === this.#draft.document;
      if (next.afterLayout && !isLaid) break;
      this.#queue.shift();
      attempt(next.act);
    }
    this.#draining = false;
  }

  /** Does at once what waits, with the lines where they were last. */
  #hurry(): void {
    if (this.#queue.length === 0) return;
    this.#hurried = true;
    this.#catchUp();
    this.#hurried = false;
  }

  #change(operation: (draft: Draft) => Draft, label?: string | null): void {
    if (this.#editor) this.#editor.apply(operation, label);
    else {
      const { document } = this.#draft;
      this.#draft = operation(this.#draft);
      if (document !== this.#draft.document) this.#restart();
      this.#chooseTitle();
      void this.#set();
    }
    this.#wake();
  }

  #become(draft: Draft): void {
    const { document } = this.#draft;
    this.#draft = draft;
    this.#chooseTitle();
    this.#goalX = undefined;
    this.#seeking = this.#awake;
    this.#sought = -1;
    if (document !== draft.document) this.#restart();
    this.#wake();
    // A caption without words has a line only as long as the caret is in it.
    const { focus } = draft.selection;
    // Not within the change that has just been made.
    if (focus.block !== this.#trial && this.#real(draft.document) !== draft.document)
      queueMicrotask(() => !this.#closed && this.#run(() => this.#dropTrial()));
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
    if (key === 'Escape') {
      if (!this.#editor) {
        this.#options.onExit?.();
        return true;
      }
      if (this.#isWaiting) this.#hurry();
      if (this.#menus?.open) return false;
    }
    if (this.#isWaiting) return this.#postpone(event, command);
    if (this.#menus?.key(event)) return true;
    const act = this.#actionOf(key, shiftKey, altKey, command);
    if (act) this.#run(act);
    return act !== undefined;
  }

  /** Has a key wait for its turn. Letters come by themselves as text, and what is copied or pasted as that. */
  #postpone(event: KeyboardEvent, command: boolean): boolean {
    const { key, shiftKey, altKey } = event;
    if (MODIFIERS.test(key) || /^F\d/.test(key)) return false;
    if (command ? /^[cvx]$/i.test(key) : key.length === 1) return false;
    const actionOf = () => this.#actionOf(key, shiftKey, altKey, command);
    // Without anything written yet, Tab leads on through the page.
    const isUsed = this.#editor || actionOf() || (key === 'Tab' && this.#hasWaiting);
    if (!isUsed) return false;
    const writes = !/^(Arrow|Home|End|Page)/.test(key);
    const act = () => this.#editor!.press(event);
    this.#run(act, { plainly: () => actionOf()?.(), writes });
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
      if (direction < 0 && unit === 'character' && this.#editor?.undoShortcut()) return;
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
    return special || this.#draining || !this.#editor || this.#editor.canUndoShortcut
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
    let next = moveCaret(this.#shown, selection.focus, move, upright ? this.#goalX : undefined);
    // Text that may not be changed is stepped over.
    while (next && upright && !textBlock(document, next.position.block))
      next = moveCaret(this.#shown, next.position, move, next.goalX);
    if (!next) return upright ? this.#moveToExtreme(move === 'up' ? -1 : 1, extend) : undefined;
    const at = next.position;
    this.#select(extend ? selection.anchor : at, at);
    if (upright) this.#goalX = next.goalX;
  }

  /** To the same height of the next page with text on it. */
  #moveByPage(direction: -1 | 1, extend: boolean): void {
    const { selection } = this.#draft;
    const from = caretAt(this.#shown, selection.focus);
    if (!from) return;
    for (let page = from.page + direction; this.#carets[page]; page += direction) {
      const x = from.x + this.#carets[page]!.left - this.#carets[from.page]!.left;
      const at = this.#writable(positionAt(this.#shown, page, x, from.top + from.height / 2));
      if (at) return this.#select(extend ? selection.anchor : at, at);
    }
    this.#moveToExtreme(direction, extend);
  }

  // Setting and showing.

  /** The first and the last page with the title on them. */
  get #titlePages(): [number, number] {
    const has = ({ lines }: PageCarets) => lines.some(({ block }) => block === TITLE_ID);
    return [this.#carets.findIndex(has), this.#carets.findLastIndex(has)];
  }

  /** Of the two places of the title the caret goes to the one in view. */
  #chooseTitle(): void {
    const { anchor, focus } = this.#draft.selection;
    if (anchor.block !== TITLE_ID && focus.block !== TITLE_ID) this.#atHead = true;
    else {
      const [first, last] = this.#titlePages;
      if (this.#session.shows(last)) this.#atHead = true;
      else if (this.#session.shows(first)) this.#atHead = false;
    }
  }

  /** `#carets` with the title only where the caret is, or would go to from the text. */
  get #shown(): readonly PageCarets[] {
    const [first, last] = this.#titlePages;
    if (first === last) return this.#carets;
    const other = this.#atHead ? first : last;
    return this.#carets.map((page, i) => {
      if (i !== other) return page;
      return { ...page, lines: page.lines.filter(({ block }) => block !== TITLE_ID) };
    });
  }

  /** Sets the text until the pages are those of the latest document. It never fails, but may give up. */
  #set(): Promise<void> {
    if (this.#setting) return this.#setting;
    if (this.#laid === this.#draft.document || this.#closed) return Promise.resolve();
    this.#setting = this.#layOut();
    return this.#setting;
  }

  async #layOut(): Promise<void> {
    let failures = 0;
    while (this.#laid !== this.#draft.document && !this.#closed) {
      const { document, selection } = this.#draft;
      const setting = this.#settings;
      // As if nobody had ever written, until somebody does. From then on lines stay where the writing has put them.
      const isAsRead = !this.#awake && document === this.#opened;
      const block = this.#awake ? selection.focus.block : isAsRead ? undefined : '';
      let error: unknown;
      try {
        await this.#session.setText(bookOf(document), block);
      } catch (reason) {
        // As when the pages are being exchanged for others, in another type.
        error = reason ?? new Error('The pages could not be set.');
      }
      if (this.#closed) break;
      if (setting !== this.#settings) continue;
      if (error) {
        if (++failures < AGAIN.times) {
          await new Promise((resolve) => setTimeout(resolve, AGAIN.after * failures));
          continue;
        }
        reportError(error);
        // The text does not depend on it.
        this.#enterNow();
        this.#hurry();
        break;
      }
      failures = 0;
      this.#carets = this.#session.carets;
      this.#laid = document;
      const written = block ? textBlock(document, block) : null;
      this.#begun = written?.kind === 'caption' && !written.text.length ? block : undefined;
      this.#enterNow();
      this.#catchUp();
      attempt(() => this.#showCaret());
    }
    // At once: whoever changes the text next has to begin anew.
    this.#setting = null;
  }

  #enterNow(): void {
    const enter = this.#entering;
    this.#entering = null;
    if (enter) attempt(enter);
  }

  /** Begins after the last words that the reader sees, rather than turning away from them. */
  #standInView(): void {
    this.#chooseTitle();
    const former = caretAt(this.#shown, this.#draft.selection.focus);
    if (former && this.#session.shows(former.page)) return this.#wake();
    if (this.#carets.length === 0) return this.#wake();
    const { width, height } = this.#session.summary!.trim;
    for (let page = this.#carets.length - 1; page >= 0; page--) {
      if (!this.#session.shows(page)) continue;
      const at = this.#writable(positionAt(this.#carets, page, width, height));
      if (!at || at.block === TITLE_ID || caretAt(this.#shown, at)?.page !== page) continue;
      return this.#select(at, at);
    }
    this.#seeking = true;
    this.#wake();
  }

  readonly #onScene = (): void => this.#showCaret();

  /** Whoever turns the page is not taken back to the caret by a letter typed just before. */
  readonly #onHold = ({ active }: { active: boolean }): void => {
    if (active) this.#seeking = false;
  };

  #anchorOf(position: number): Anchor | null {
    if (!this.#awake || this.#selecting || this.#laid !== this.#draft.document) return null;
    const place = caretAt(this.#shown, this.#editor!.placeOf(position));
    if (!place || !this.#session.shows(place.page)) return null;
    const { width, height } = this.#session.summary!.trim;
    const at = { page: place.page, x: place.x / width, y: place.top / height };
    const top = this.#session.placeInWindow(at);
    const foot = this.#session.placeInWindow({ ...at, y: (place.top + place.height) / height });
    return top && foot && { x: top.x, top: top.y, bottom: foot.y };
  }

  /** Draws caret and selection, and turns to the page of the caret if it is wanted there. */
  #showCaret(): void {
    if (!this.#awake || this.#laid !== this.#draft.document) return;
    this.#menus?.show();
    const { selection } = this.#draft;
    const session = this.#session;
    const place = caretAt(this.#shown, selection.focus);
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
      for (const { page, x, y, width, height } of rangeRects(this.#shown, anchor, focus)) {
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
      const place = caretAt(this.#shown, at);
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
    if (!view || !this.#awake) return;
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
    if (!this.#awake || !(this.#editor ?? this.#first)?.focused) return;
    this.#blink = setInterval(() => {
      this.#lit = !this.#lit;
      this.#showCaret();
    }, BLINK);
  }

  // Handing over.

  /** Something has been written, and will be handed over in a while. */
  #touch(): void {
    this.#restart();
    this.dispatchEvent(new Event('change'));
  }

  get #patience(): number {
    return this.#editor ? PATIENCE : EDITOR_PATIENCE;
  }

  #restart(): void {
    clearTimeout(this.#rest);
    const now = performance.now();
    this.#since ??= now;
    const wait = Math.min(REST, Math.max(0, this.#since + this.#patience - now));
    this.#rest = setTimeout(() => this.#onRest(), wait);
  }

  #onRest(): void {
    const since = this.#since!;
    this.#handOver();
    if (!this.#hasWaiting) return;
    const now = performance.now();
    const isLate = now - since >= this.#patience;
    // Without a place for it, it can only be kept until the pages have been set or the reader leaves.
    if (isLate && !this.#entering && !this.#first?.composing) {
      this.#finish();
      this.#handOver();
    } else {
      this.#since = isLate ? now : since;
      this.#restart();
    }
  }

  #handOver(isLast = false): void {
    clearTimeout(this.#rest);
    this.#since = undefined;
    const document = this.#real(this.#draft.document);
    const edits = this.#log.take(document, isLast);
    this.#handed = document.blocks;
    if (edits.length > 0) this.#options.saver?.save(edits);
    this.dispatchEvent(new Event('change'));
  }

  /** `isLast` if nothing can be undone after it. */
  #leaveNow(isLast = false): void {
    this.#finish();
    this.#handOver(isLast);
    this.#options.saver?.flush();
  }
}

/** Whatever goes wrong with one thing, what comes after it is still done. */
function attempt(act: () => void): void {
  try {
    act();
  } catch (error) {
    reportError(error);
  }
}

const isSame = (a: TextPosition, b: TextPosition): boolean =>
  a.block === b.block && a.offset === b.offset;

const MODIFIERS = /^(Shift|Control|Alt|Meta|CapsLock|Dead|Unidentified|Process)$/;
