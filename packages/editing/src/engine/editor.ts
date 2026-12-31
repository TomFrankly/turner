import {
  atomic,
  blockIdsPlugin,
  buildSchema,
  type Command,
  commandsOf,
  type EditorState,
  type EditorView,
  type Extension,
  externalHtml,
  inStep,
  linkAround,
  listHtml,
  markActive,
  type MenuState,
  mountEditor,
  Plugin,
  redo,
  setLink,
  TextSelection,
  toggle,
  undo,
} from '@parasolui/editor';
import type { Inline, InlineStyle } from '@turner/core';
import type { TextPosition } from '@turner/typeset/carets';
import { isListKind, takesAll, temporaryId } from '../document.ts';
import { type Draft, insertPieces, insertText, removeSelected } from '../draft.ts';
import { RichText } from '../rich-text.ts';
import { Bridge, styleOf } from './bridge.ts';
import { become, settling } from './changes.ts';
import { KINDS, offered } from './kinds.ts';
import type { Mentioning } from './mention.ts';
import { readPaste } from './paste.ts';

/** What the editor asks of the page it is written on. */
export interface EditorHost {
  /** The text or the selection is another. */
  changed(draft: Draft): void;
  /** A key, before the editor has it. True if it was used. */
  key(event: KeyboardEvent): boolean;
  /** Whether something still waits for the page to be set, after which everything else has its turn. */
  isWaiting(): boolean;
  /** Does it when nothing is waiting. */
  run(act: () => void): void;
  /** Does at once what is waiting. */
  hurry(): void;
  menus(state: MenuState): void;
  /** The address for the selected words is to be asked for. */
  askForLink(): void;
}

/** The paste after Ctrl+Shift+V comes within this time, ms. */
const PASTE_SOON = 1000;

type Handlers = NonNullable<ConstructorParameters<typeof Plugin>[0]['props']>;

/**
 * Parasol UI's editor, which has the text while the pages show it. Its field is in the window where the caret is drawn,
 * but nobody sees it: phone keyboards, corrections, composition, dictation and screen readers find an ordinary one. It
 * knows nothing of pages; what depends on them is for the host to answer.
 */
export class Editor {
  readonly view: EditorView;
  readonly #bridge: Bridge;
  readonly #host: EditorHost;
  readonly #frame: HTMLElement;
  readonly #sheet: HTMLElement;
  #plainUntil = 0;
  /** Where the caret is within the sheet, in the state it was measured in, px. */
  #measured: { state: EditorState; x: number; y: number } | undefined;

  constructor(parent: Element | globalThis.Node, draft: Draft, label: string, host: EditorHost) {
    this.#host = host;
    this.#frame = document.createElement('div');
    this.#sheet = document.createElement('div');
    Object.assign(this.#frame.style, FRAME);
    Object.assign(this.#sheet.style, SHEET);
    this.#frame.lang = draft.document.frame.meta.language;
    this.#frame.append(this.#sheet);
    parent.appendChild(this.#frame);

    const pages: Extension = { name: 'pages', plugins: () => this.#plugins() };
    const extensions = [
      ...KINDS,
      pages,
      ...(takesAll(draft.document)
        ? [offered((operation, name) => this.apply(operation, name))]
        : []),
    ];
    this.#bridge = new Bridge(buildSchema(extensions), draft.document);
    let begun = false;
    this.view = mountEditor(this.#sheet, extensions, {
      doc: this.#bridge.nodeOf(draft.document),
      label,
      onchange() {},
      ontransaction: (_transaction, before, after) => {
        if (begun && (before.doc !== after.doc || !before.selection.eq(after.selection)))
          host.changed(this.draft);
      },
      onmenus: (state) => begun && host.menus(state),
      // The host has seen the key already.
      onslashkey: () => false,
      onlinkfield: () => host.askForLink(),
    });
    Object.assign(this.view.dom.style, { outline: 'none', whiteSpace: 'pre' });
    this.apply(() => draft);
    begun = true;
  }

  get draft(): Draft {
    const { doc, selection } = this.view.state;
    return {
      document: this.#bridge.documentOf(doc),
      selection: { anchor: this.placeOf(selection.anchor), focus: this.placeOf(selection.head) },
    };
  }

  /** The place in the text of a position of the editor's document, or the nearest there is. */
  placeOf(position: number): TextPosition {
    const { doc } = this.view.state;
    const at = Math.min(position, doc.content.size);
    const place = this.#bridge.placeOf(doc, at);
    return place ?? this.#bridge.placeOf(doc, TextSelection.near(doc.resolve(at)).head)!;
  }

  get styles(): InlineStyle[] {
    const { state } = this.view;
    return Object.values(state.schema.marks).flatMap((mark) => {
      const style = styleOf(mark.name);
      return style && markActive(state, mark) ? [style] : [];
    });
  }

  get canUndo(): boolean {
    return undo(this.view.state);
  }

  get canRedo(): boolean {
    return redo(this.view.state);
  }

  get composing(): boolean {
    return this.view.composing;
  }

  get focused(): boolean {
    return this.view.hasFocus();
  }

  focus(): void {
    if (!this.view.hasFocus()) this.view.focus();
  }

  blur(): void {
    this.view.dom.blur();
  }

  /** Takes in what the browser has written and not told of yet. */
  flush(): void {
    // ProseMirror has no public call for it.
    const { domObserver } = this.view as unknown as { domObserver?: { flush(): void } };
    domObserver?.flush();
  }

  dispose(): void {
    this.view.destroy();
    this.#frame.remove();
  }

  /** Changes text or selection. A change of the text is one step for undo, unless the label is null. */
  apply(operation: (draft: Draft) => Draft, label: string | null = 'Edit'): void {
    const before = this.draft;
    const after = operation(before);
    if (after !== before) this.view.dispatch(become(this.view.state, this.#bridge, after, label));
  }

  /** As if it had been typed. */
  type(text: string): void {
    const { view } = this;
    const { from, to } = view.state.selection;
    const plainly = () => view.state.tr.insertText(text, from, to);
    if (!view.someProp('handleTextInput', (handle) => handle(view, from, to, text, plainly)))
      view.dispatch(plainly());
  }

  /** Gives the editor a key that had to wait. */
  press(event: KeyboardEvent): void {
    this.view.someProp('handleKeyDown', (handle) => handle(this.view, event));
  }

  toggle(style: InlineStyle): void {
    const { view } = this;
    const mark = TOGGLED[style];
    if (mark) toggle(mark)(view.state, view.dispatch, view);
  }

  /** The address of the link with the caret or the beginning of the selection. */
  get link(): string | null {
    const { state } = this.view;
    return linkAround(state, state.selection.from)?.href ?? null;
  }

  setLink(address: string): void {
    setLink(this.view, address);
  }

  /** The language of the book. */
  get language(): string {
    return this.#frame.lang;
  }

  get takesMentions(): boolean {
    const { schema, selection } = this.view.state;
    return Boolean(schema.cached.takesAll) && selection.$from.parent.type.name !== 'title';
  }

  /** Puts a mention where the words are that asked for it, and a space behind it unless there is one. */
  mention({ from, to }: { from: number; to: number }, { text, mention }: Mentioning): void {
    const { state } = this.view;
    const run: Inline = { text, atom: true, mention };
    const next = state.doc.textBetween(to, state.doc.resolve(to).end(), undefined, ' ');
    const made = [state.schema.nodes.sealed!.create({ run })];
    if (!/^\s/.test(next)) made.push(state.schema.text(' '));
    const transaction = state.tr.replaceWith(from, to, made);
    transaction.setSelection(TextSelection.create(transaction.doc, from + 2));
    this.view.dispatch(atomic(transaction, 'Mention'));
  }

  undo(): void {
    undo(this.view.state, this.view.dispatch);
  }

  redo(): void {
    redo(this.view.state, this.view.dispatch);
  }

  /** Takes back what a Markdown shortcut or smart typing has just done; false if none has. */
  undoShortcut(): boolean {
    const { view } = this;
    return this.#undoRule?.(view.state, view.dispatch, view) ?? false;
  }

  get canUndoShortcut(): boolean {
    return this.#undoRule?.(this.view.state) ?? false;
  }

  get #undoRule(): Command | undefined {
    return commandsOf(this.view.state).get('history.undoRule')?.run;
  }

  /** Brings the caret of the field to where the caret is seen, px: input methods open their lists there. */
  place(x: number, y: number): void {
    const { view } = this;
    if (this.#measured?.state !== view.state) {
      const caret = view.coordsAtPos(view.state.selection.head);
      const sheet = this.#sheet.getBoundingClientRect();
      this.#measured = { state: view.state, x: caret.left - sheet.left, y: caret.top - sheet.top };
    }
    const at = this.#measured!;
    const moved = `translate(${Math.round(x - at.x)}px, ${Math.round(y - at.y)}px)`;
    if (this.#sheet.style.transform !== moved) this.#sheet.style.transform = moved;
  }

  #plugins(): { plugin: Plugin; priority: number }[] {
    const cleaning = ({ transformPastedHTML }: typeof externalHtml) =>
      new Plugin({ props: { transformPastedHTML } });
    return [
      { plugin: new Plugin({ props: this.#props() }), priority: 1002 },
      { plugin: cleaning(externalHtml), priority: 960 },
      { plugin: cleaning(listHtml), priority: 955 },
      { plugin: blockIdsPlugin(temporaryId), priority: -950 },
      // After the ids.
      { plugin: settling(this.#bridge), priority: -960 },
    ];
  }

  #props(): Handlers {
    const host = this.#host;
    return {
      // The page is turned instead.
      handleScrollToSelection: () => true,
      handleKeyDown: (_view, event) => {
        const command = event.ctrlKey || event.metaKey;
        if (command && event.shiftKey && event.key.toLowerCase() === 'v')
          this.#plainUntil = performance.now() + PASTE_SOON;
        return host.key(event);
      },
      handleKeyPress: (_view, event) => {
        if (!host.isWaiting() || event.ctrlKey || event.metaKey || event.key.length !== 1)
          return false;
        host.run(() => this.type(event.key));
        return true;
      },
      handleTextInput: (_view, _from, _to, text) => {
        if (!this.#spansBlocks) return false;
        inStep('Typing', () => {
          this.apply(removeSelected);
          this.type(text);
        });
        return true;
      },
      handlePaste: (_view, event) => {
        event.preventDefault();
        const data = event.clipboardData;
        const [html, text] = [data?.getData('text/html') ?? '', data?.getData('text/plain') ?? ''];
        const plain = performance.now() < this.#plainUntil;
        this.#plainUntil = 0;
        host.run(() => this.#paste({ html, text }, plain));
        return true;
      },
      handleDrop: () => true,
      handleDOMEvents: {
        cut: (view, event) => {
          event.preventDefault();
          if (view.state.selection.empty) return true;
          const { clipboardData } = event;
          const copy = { clipboardData, bubbles: true, cancelable: true };
          view.dom.dispatchEvent(new ClipboardEvent('copy', copy));
          host.run(() => this.apply(removeSelected, 'Cut'));
          return true;
        },
        compositionstart: () => {
          host.hurry();
          if (this.#spansBlocks) this.apply(removeSelected);
          return false;
        },
        beforeinput: (view, event) => this.#beforeInput(view, event),
      },
    };
  }

  #beforeInput(view: EditorView, event: InputEvent): boolean {
    const { inputType, data } = event;
    if (view.composing || event.isComposing) return false;
    const host = this.#host;
    let act: (() => void) | undefined;
    if (inputType === 'historyUndo') act = () => this.undo();
    if (inputType === 'historyRedo') act = () => this.redo();
    if (inputType === 'insertText' && data && host.isWaiting()) act = () => this.type(data);
    if (act) {
      event.preventDefault();
      host.run(act);
      return true;
    }
    if (!/^insert(Text|ReplacementText)$/.test(inputType)) return false;
    host.hurry();
    if (this.#spansBlocks) this.apply(removeSelected);
    return false;
  }

  get #spansBlocks(): boolean {
    const { $from, $to } = this.view.state.selection;
    return !$from.sameParent($to);
  }

  #paste(copied: { html: string; text: string }, plain: boolean): void {
    const { view } = this;
    const { parent } = view.state.selection.$from;
    if (parent.type.name === 'code_block') {
      const lines = RichText.plain(copied.text.replace(/\r\n?/g, '\n'));
      return this.apply((draft) => insertText(draft, lines), 'Paste');
    }
    const pasted = readPaste(view, this.#bridge, copied, plain);
    let pieces;
    if ('address' in pasted) {
      const { address } = pasted;
      if (!view.state.selection.empty && !this.#spansBlocks) return this.setLink(address);
      const text = copied.text.trim().replace(/^mailto:/i, '');
      pieces = [{ kind: 'paragraph' as const, text: RichText.of([{ text, link: address }]) }];
    } else ({ pieces } = pasted);
    const [first] = pieces;
    if (!first) return;
    // Plain words are to look like those around them.
    if (pieces.length === 1 && first.kind === 'paragraph' && first.text.isPlain) {
      return inStep('Paste', () => {
        if (this.#spansBlocks) this.apply(removeSelected);
        view.dispatch(atomic(view.state.tr.insertText(first.text.text), 'Paste'));
      });
    }
    // Lines that come among the items of a list are items.
    const kind = this.#bridge.kindOf(parent);
    const plainLines = pieces.every((piece) => piece.kind === 'paragraph' && piece.text.isPlain);
    if (isListKind(kind) && plainLines)
      pieces = pieces.map((piece) => ({
        ...piece,
        kind,
        ...(kind === 'todo' && { checked: false }),
      }));
    const placed = pieces;
    this.apply((draft) => insertPieces(draft, placed), 'Paste');
  }
}

const TOGGLED: Partial<Record<InlineStyle, Parameters<typeof toggle>[0]>> = {
  bold: 'strong',
  italic: 'em',
  underline: 'underline',
  strikethrough: 'strikethrough',
  code: 'code',
};

const FRAME: Partial<CSSStyleDeclaration> = {
  position: 'fixed',
  inset: '0',
  // Unlike `hidden`, this cannot be scrolled, not even by a browser that looks for the caret.
  overflow: 'clip',
  opacity: '0',
  pointerEvents: 'none',
  zIndex: '1',
};
const SHEET: Partial<CSSStyleDeclaration> = {
  position: 'absolute',
  left: '0',
  top: '0',
  width: 'max-content',
  minWidth: '1px',
  caretColor: 'transparent',
  // Below this, phones zoom in on a field that gets the focus.
  fontSize: '16px',
  lineHeight: '1.2',
};
