export interface Commands {
  next(): void;
  previous(): void;
  first(): void;
  last(): void;
  /** Leaves whatever is innermost: the contents or the type, then the book. */
  leave(): void;
  contents(): void;
  view(): void;
  light(): void;
  sound(): void;
  type(): void;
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
  '+': 'larger',
  // The same key without Shift.
  '=': 'larger',
  '-': 'smaller',
  _: 'smaller',
};

export function listenForKeys(commands: Commands): void {
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const command = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!command) return;
    // The scrubber has its own use for arrows and Home/End; a focused button owns the space bar.
    if (target instanceof HTMLInputElement && command !== 'leave' && event.key.length > 1) return;
    if (target instanceof HTMLButtonElement && event.key === ' ') return;
    // Letting a key repeat would flip toggles back and forth.
    if (event.repeat && command !== 'next' && command !== 'previous') return;
    event.preventDefault();
    commands[command]();
  });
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
  ) {
    window.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse' || ownsPointer()) return;
      if (event.clientY > window.innerHeight * 0.84 || event.target !== canvas) this.show(2500);
    });
    let down: { x: number; y: number } | undefined;
    canvas.addEventListener('pointerdown', (event) => {
      down =
        event.pointerType !== 'mouse' && event.isPrimary
          ? { x: event.clientX, y: event.clientY }
          : undefined;
    });
    // Asked as the finger goes down, but after every listener has had the chance to claim it.
    window.addEventListener('pointerdown', () => {
      if (this.ownsPointer()) down = undefined;
    });
    canvas.addEventListener('pointerup', (event) => {
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) return;
      if (this.shown) this.hide();
      else this.show(6000);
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
