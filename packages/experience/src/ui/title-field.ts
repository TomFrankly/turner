import { button } from './controls.ts';
import { element } from './dom.ts';

/** Colours for covers and labels, muted as those of card and plastic are. */
export const DYES: readonly { name: string; color: string }[] = [
  { name: 'Red', color: '#c0392b' },
  { name: 'Orange', color: '#d98324' },
  { name: 'Yellow', color: '#d9b13b' },
  { name: 'Green', color: '#4d8b57' },
  { name: 'Teal', color: '#2f7f86' },
  { name: 'Blue', color: '#3d62a8' },
  { name: 'Purple', color: '#7a4f9a' },
  { name: 'Manila', color: '#c9a86a' },
];

/** What has been typed. */
export interface TitleDraft {
  text: string;
  /** Offsets as those of an input: the same twice for a caret. */
  selection: readonly [from: number, to: number];
  color: string | undefined;
  /** Whether what is typed gets here, and there is a caret. */
  focused: boolean;
}

export interface TitleTask {
  /** What it is the title of, for those who cannot see it. */
  label: string;
  text?: string;
  /** One of `DYES`. Without it no colours are offered. */
  color?: string;
  change(draft: TitleDraft): void;
  /** Enter, with something to go by: `title` is never empty. */
  done(title: string, color: string | undefined): void;
  cancel(): void;
}

const LONGEST = 200;

/**
 * An input that nobody sees, for a title that is written on something in the picture: phone keyboards, corrections,
 * composition and screen readers find an ordinary one. Beside it is a row of colours.
 */
export class TitleField {
  readonly element = element('div', { class: 'lettering', role: 'group' });
  readonly #input = element('input', {
    type: 'text',
    class: 'title-field',
    autocomplete: 'off',
    autocapitalize: 'sentences',
    enterkeyhint: 'done',
    maxlength: LONGEST,
  });
  readonly #dyes = element('div', { class: 'dyes', role: 'radiogroup', 'aria-label': 'Colour' });
  readonly #done = button('Done', 'Done (Enter)');
  readonly #swatches: HTMLInputElement[];
  readonly #abort = new AbortController();
  #task: TitleTask | undefined;
  #busy = false;

  constructor() {
    this.#swatches = DYES.map(({ name, color }) => {
      const swatch = element('input', { type: 'radio', name: 'dye', value: color, title: name });
      swatch.setAttribute('aria-label', name);
      swatch.style.setProperty('--dye', color);
      return swatch;
    });
    this.#dyes.append(...this.#swatches);
    this.#done.className = 'done';
    this.element.append(this.#input, this.#dyes, this.#done);
    this.element.hidden = true;
    const listen = { signal: this.#abort.signal };
    const input = this.#input;
    for (const news of ['input', 'focus', 'blur', 'select'] as const)
      input.addEventListener(news, () => this.#tell(), listen);
    // Some browsers tell the document of a caret that moves in an input, others the input.
    const moved = () => this.#hasFocus && this.#tell();
    document.addEventListener('selectionchange', moved, listen);
    input.addEventListener('selectionchange', moved, listen);
    // Colours are chosen with the arrow keys, and leave the title as it is.
    this.element.addEventListener('keydown', (event) => this.#onKey(event), listen);
    this.element.addEventListener('keyup', (event) => event.stopPropagation(), listen);
    this.#dyes.addEventListener('change', () => this.#tell(), listen);
    // The title keeps the focus, and a phone its keyboard.
    for (const press of ['pointerdown', 'mousedown'])
      this.element.addEventListener(press, (event) => event.preventDefault(), listen);
    this.#done.addEventListener('click', () => this.#finish(), listen);
    const view = window.visualViewport;
    for (const change of ['resize', 'scroll'] as const)
      view?.addEventListener(change, () => this.#keepClear(), listen);
  }

  get active(): boolean {
    return this.#task !== undefined;
  }

  /** While what was typed is on its way, it can still be seen but not changed. */
  set busy(busy: boolean) {
    this.#busy = busy;
    this.element.toggleAttribute('data-busy', busy);
    this.#input.readOnly = busy;
    for (const swatch of this.#swatches) swatch.disabled = busy;
    this.#showDone();
    this.#tell();
  }

  /** Height of what a keyboard covers of the window, px. */
  get covered(): number {
    const view = window.visualViewport;
    return view ? Math.max(0, window.innerHeight - view.offsetTop - view.height) : 0;
  }

  /** Call it in the handler of a click, or phones will not show a keyboard. */
  begin(task: TitleTask): void {
    this.end();
    const input = this.#input;
    input.value = task.text ?? '';
    input.setAttribute('aria-label', task.label);
    this.element.setAttribute('aria-label', task.label);
    this.#dyes.hidden = task.color === undefined;
    for (const swatch of this.#swatches) swatch.checked = swatch.value === task.color;
    this.element.hidden = false;
    this.#task = task;
    this.busy = false;
    this.#keepClear();
    this.focus();
    input.select();
    this.#tell();
  }

  /** @param selection where to go on, as in `HTMLInputElement.setSelectionRange` */
  focus(selection?: { anchor: number; offset: number }): void {
    this.#input.focus({ preventScroll: true });
    if (!selection) return;
    const { anchor, offset } = selection;
    const direction = offset < anchor ? 'backward' : 'forward';
    this.#input.setSelectionRange(Math.min(anchor, offset), Math.max(anchor, offset), direction);
  }

  end(): void {
    if (!this.#task) return;
    this.#task = undefined;
    this.element.hidden = true;
  }

  dispose(): void {
    this.end();
    this.#abort.abort();
    this.element.remove();
  }

  get #hasFocus(): boolean {
    const root = this.element.getRootNode() as Document | ShadowRoot;
    return root.activeElement === this.#input;
  }

  get #color(): string | undefined {
    return this.#dyes.hidden ? undefined : this.#swatches.find(({ checked }) => checked)?.value;
  }

  #tell(): void {
    const { value, selectionStart, selectionEnd } = this.#input;
    this.#showDone();
    this.#task?.change({
      text: value,
      selection: [selectionStart ?? value.length, selectionEnd ?? value.length],
      color: this.#color,
      focused: this.#hasFocus && !this.#busy,
    });
  }

  #showDone(): void {
    const isEmpty = this.#input.value.trim() === '';
    this.#done.setAttribute('aria-disabled', String(isEmpty || this.#busy));
  }

  #finish(): void {
    const title = this.#input.value.trim();
    if (title && !this.#busy) this.#task?.done(title, this.#color);
  }

  #onKey(event: KeyboardEvent): void {
    // The cabinet and the book have their own use for these keys.
    event.stopPropagation();
    // An input method ends its word with Enter or Escape; some browsers say so only by this code.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') this.#task?.cancel();
    else if (event.key === 'Enter' && event.target !== this.#done) this.#finish();
    else return;
    event.preventDefault();
  }

  #keepClear(): void {
    const around = this.element.parentElement;
    around?.style.setProperty('--covered', `${this.covered}px`);
  }
}
