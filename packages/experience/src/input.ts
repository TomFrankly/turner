export interface Commands {
  next(): void;
  previous(): void;
  first(): void;
  last(): void;
  /** Leaves whatever is innermost: the contents or the type, then the book. */
  leave(): void;
  contents(): void;
  view(): void;
  light?: (() => void) | undefined;
  sound(): void;
  type(): void;
  /** Left out where nothing can be written. */
  write?: (() => void) | undefined;
  larger(): void;
  smaller(): void;
}

const KEYS: Record<string, keyof Commands> = {
  ArrowRight: 'next',
  PageDown: 'next',
  ' ': 'next',
  ArrowLeft: 'previous',
  PageUp: 'previous',
  Home: 'first',
  End: 'last',
  Escape: 'leave',
  c: 'contents',
  v: 'view',
  l: 'light',
  s: 'sound',
  t: 'type',
  Enter: 'write',
  '+': 'larger',
  // The same key without Shift.
  '=': 'larger',
  '-': 'smaller',
  _: 'smaller',
};

export function listenForKeys(target: EventTarget, commands: Commands, signal: AbortSignal): void {
  target.addEventListener(
    'keydown',
    (event) => {
      if (!(event instanceof KeyboardEvent) || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const focused = event.target instanceof HTMLElement ? event.target : null;
      const name = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      const command = name && commands[name];
      if (!command) return;
      // The scrubber has its own use for arrows and Home/End; a focused button owns the space bar and Enter.
      if (focused instanceof HTMLInputElement && name !== 'leave' && event.key.length > 1) return;
      const isLink = focused instanceof HTMLAnchorElement;
      if ((focused instanceof HTMLButtonElement || isLink) && /^( |Enter)$/.test(event.key)) return;
      // Letting a key repeat would flip toggles back and forth.
      if (event.repeat && name !== 'next' && name !== 'previous') return;
      event.preventDefault();
      command();
    },
    { signal },
  );
}

/**
 * Keeps the controls out of sight until they are wanted: the pointer nears the lower edge, or a finger
 * taps something other than the book.
 */
export class Presence {
  #timer = 0;
  #held = false;

  constructor(
    readonly root: HTMLElement,
    canvas: HTMLElement,
    private readonly ownsPointer: () => boolean,
    signal: AbortSignal,
  ) {
    const options = { signal };
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerType !== 'mouse' || ownsPointer()) return;
        const { top, height } = canvas.getBoundingClientRect();
        if (event.clientY > top + height * 0.84 || event.target !== canvas) this.show(2500);
      },
      options,
    );
    let down: { x: number; y: number } | undefined;
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        down =
          event.pointerType !== 'mouse' && event.isPrimary
            ? { x: event.clientX, y: event.clientY }
            : undefined;
      },
      options,
    );
    // Asked as the finger goes down, but after every listener has had the chance to claim it.
    window.addEventListener(
      'pointerdown',
      () => {
        if (this.ownsPointer()) down = undefined;
      },
      options,
    );
    canvas.addEventListener(
      'pointerup',
      (event) => {
        if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) return;
        if (this.shown) this.hide();
        else this.show(6000);
      },
      options,
    );
    signal.addEventListener('abort', () => {
      this.#held = false;
      this.hide();
    });
  }

  get shown(): boolean {
    return 'chrome' in this.root.dataset;
  }

  show(forMs: number): void {
    this.root.dataset.chrome = '';
    clearTimeout(this.#timer);
    if (!this.#held) this.#timer = window.setTimeout(() => this.hide(), forMs);
  }

  hide(): void {
    if (this.#held) return;
    clearTimeout(this.#timer);
    delete this.root.dataset.chrome;
  }

  /** While held the controls stay, as when the contents are open beside them. */
  hold(held: boolean): void {
    this.#held = held;
    this.show(2500);
  }
}
