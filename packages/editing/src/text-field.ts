/** What is done in the field, in offsets of the text it holds. */
export interface TextFieldEvents {
  /** Text was typed, dictated, corrected or composed in place of what was between two offsets. */
  replace(from: number, to: number, text: string): void;
  /** Everything selected was replaced, which was more than the field can say. */
  replaceSelected(text: string): void;
  /** Something is deleted beyond the first or last character. */
  deleteBeyond(direction: -1 | 1): void;
  select(anchor: number, focus: number): void;
  /** The keyboard took the caret beyond an edge of the text. */
  leave(direction: -1 | 1): void;
  /** Before the field changes; true if it is not to. */
  intercept(event: InputEvent): boolean;
}

export interface TextFieldState {
  text: string;
  anchor: number;
  focus: number;
  /** The text is not a block's but a selection of several, all of it selected. */
  whole: boolean;
}

/**
 * A text field that nobody sees, holding the paragraph with the caret. Everything that can write in a text field can
 * so write in a book: phone keyboards and their corrections, composition, dead keys, dictation. Screen readers read it.
 *
 * It has an empty line above and below the paragraph. Keyboards of phones do not tell of a backspace with nothing
 * before the caret, so there is a line's end that it can delete; and a capital is suggested after it.
 */
export class TextField {
  readonly element: HTMLTextAreaElement;
  readonly #events: TextFieldEvents;
  readonly #abort = new AbortController();
  #state: TextFieldState = { text: '', anchor: 0, focus: 0, whole: false };
  #composing = false;
  #pending: TextFieldState | undefined;

  constructor(parent: Node, label: string, language: string, events: TextFieldEvents) {
    this.#events = events;
    const field = (this.element = document.createElement('textarea'));
    field.setAttribute('aria-label', label);
    field.setAttribute('autocapitalize', 'sentences');
    field.setAttribute('autocorrect', 'on');
    field.autocomplete = 'off';
    field.spellcheck = true;
    field.lang = language;
    field.wrap = 'off';
    Object.assign(field.style, {
      position: 'fixed',
      left: '50%',
      top: '40%',
      width: '2px',
      height: '1.2em',
      margin: '0',
      padding: '0',
      border: '0',
      outline: '0',
      overflow: 'hidden',
      resize: 'none',
      opacity: '0',
      pointerEvents: 'none',
      caretColor: 'transparent',
      // Below this, phones zoom in on a field that gets the focus.
      fontSize: '16px',
      lineHeight: '1.2',
      zIndex: '1',
    } satisfies Partial<CSSStyleDeclaration>);
    const listen = { signal: this.#abort.signal };
    field.addEventListener(
      'beforeinput',
      (event) => {
        if (events.intercept(event) && event.cancelable) event.preventDefault();
      },
      listen,
    );
    field.addEventListener('input', () => this.#onInput(), listen);
    field.addEventListener('compositionstart', () => (this.#composing = true), listen);
    field.addEventListener('compositionend', () => this.#onComposed(), listen);
    document.addEventListener('selectionchange', () => this.#onSelection(), listen);
    // Where a selection in a field is not one of the document's.
    field.addEventListener('selectionchange', () => this.#onSelection(), listen);
    parent.appendChild(field);
  }

  get composing(): boolean {
    return this.#composing;
  }

  get focused(): boolean {
    return (this.element.getRootNode() as Document | ShadowRoot).activeElement === this.element;
  }

  focus(): void {
    this.element.focus({ preventScroll: true });
  }

  /** Brings the field in line with the document. What is being composed is left alone until it is finished. */
  show(state: TextFieldState): void {
    this.#pending = undefined;
    if (this.#composing) {
      this.#pending = state;
      this.#state = { ...state, text: this.element.value.slice(1, -1), whole: false };
      return;
    }
    this.#state = state;
    const { element } = this;
    const value = `\n${state.text}\n`;
    if (element.value !== value) element.value = value;
    const from = Math.min(state.anchor, state.focus) + 1;
    const to = Math.max(state.anchor, state.focus) + 1;
    if (element.selectionStart !== from || element.selectionEnd !== to)
      element.setSelectionRange(from, to, state.focus < state.anchor ? 'backward' : 'forward');
  }

  /** Where the caret is seen, px: menus of input methods open there, and phones scroll it into view. */
  place(x: number, y: number, height: number): void {
    Object.assign(this.element.style, { left: `${x}px`, top: `${y}px`, height: `${height}px` });
  }

  dispose(): void {
    this.#abort.abort();
    this.element.remove();
  }

  #onComposed(): void {
    this.#composing = false;
    // Some browsers send the last input after this, others before.
    setTimeout(() => {
      if (this.#pending && !this.#composing) this.show(this.#pending);
    });
  }

  #onInput(): void {
    const { value, selectionStart } = this.element;
    const { text, whole } = this.#state;
    const events = this.#events;
    if (whole) return events.replaceSelected(value.replace(/^\n/, '').replace(/\n$/, ''));
    const old = `\n${text}\n`;
    if (value === old) return;
    // What stands after the caret was there before; so of several equal letters the right one counts as typed.
    const most = Math.min(old.length, value.length - selectionStart);
    let after = 0;
    while (after < most && old.at(-1 - after) === value.at(-1 - after)) after++;
    let before = 0;
    const rest = Math.min(old.length, value.length) - after;
    while (before < rest && old[before] === value[before]) before++;
    const [from, to] = [before, old.length - after];
    const typed = value.slice(before, value.length - after);
    this.#state = { ...this.#state, text: value.slice(1, -1) };
    if (!typed && from === 0 && to === 1) events.deleteBeyond(-1);
    else if (!typed && from === old.length - 1) events.deleteBeyond(1);
    else {
      const clamp = (offset: number) => Math.min(Math.max(offset - 1, 0), text.length);
      events.replace(clamp(from), clamp(to), typed);
    }
  }

  #onSelection(): void {
    if (this.#composing || !this.focused || this.#state.whole) return;
    const { value, selectionStart, selectionEnd, selectionDirection } = this.element;
    const { text, anchor, focus } = this.#state;
    // An input event that explains the difference is still to come.
    if (value !== `\n${text}\n`) return;
    const backward = selectionDirection === 'backward';
    const [from, to] = [selectionStart - 1, selectionEnd - 1];
    if (from === Math.min(anchor, focus) && to === Math.max(anchor, focus)) return;
    if (from === to && from < 0) return this.#events.leave(-1);
    if (from === to && from > text.length) return this.#events.leave(1);
    const within = (offset: number) => Math.min(Math.max(offset, 0), text.length);
    const [a, b] = [within(from), within(to)];
    this.#state = { ...this.#state, anchor: backward ? b : a, focus: backward ? a : b };
    this.#events.select(this.#state.anchor, this.#state.focus);
  }
}
