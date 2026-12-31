/**
 * A field to write in until the editor has been loaded. Phones show a keyboard only for one that gets the focus in the
 * handler of a press, and hand it on to another without closing it.
 */
export class FirstField {
  readonly element = document.createElement('textarea');
  #composing: Promise<void> | undefined;

  constructor(
    parent: Node,
    label: string,
    language: string,
    key: (event: KeyboardEvent) => boolean,
  ) {
    const field = this.element;
    field.setAttribute('aria-label', label);
    field.lang = language;
    field.autocomplete = 'off';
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
      // Below this, phones zoom in on a field that gets the focus.
      fontSize: '16px',
    } satisfies Partial<CSSStyleDeclaration>);
    field.addEventListener('keydown', (event) => {
      event.stopPropagation();
      // The field has these itself, and gives them on.
      const isOwn = event.key === 'Enter' || (event.key === 'Backspace' && field.value);
      if (!isOwn && key(event)) event.preventDefault();
    });
    field.addEventListener('keyup', (event) => event.stopPropagation());
    field.addEventListener('compositionstart', () => {
      this.#composing = new Promise((resolve) =>
        // Some browsers send the last input after this, others before.
        field.addEventListener(
          'compositionend',
          () =>
            setTimeout(() => {
              this.#composing = undefined;
              resolve();
            }),
          { once: true },
        ),
      );
    });
    parent.appendChild(field);
  }

  /** Until no word is being composed. */
  get resting(): Promise<void> {
    return this.#composing ?? Promise.resolve();
  }

  get composing(): boolean {
    return this.#composing !== undefined;
  }

  /** What is in it, which it then no longer has; nothing while a word is being composed, unless this `isLast`. */
  take(isLast: boolean): string {
    if (this.composing && !isLast) return '';
    const { value } = this.element;
    this.element.value = '';
    return value;
  }

  get text(): string {
    return this.element.value;
  }

  get focused(): boolean {
    return (this.element.getRootNode() as Document | ShadowRoot).activeElement === this.element;
  }

  focus(): void {
    this.element.focus({ preventScroll: true });
  }

  blur(): void {
    this.element.blur();
  }

  place(x: number, y: number): void {
    Object.assign(this.element.style, { left: `${x}px`, top: `${y}px` });
  }

  dispose(): void {
    this.element.remove();
  }
}
