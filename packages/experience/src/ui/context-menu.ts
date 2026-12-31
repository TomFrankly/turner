import { element } from './dom.ts';
import { beside, closeOutside, focusedBeside, roomOf } from './popup.ts';

export interface MenuEntry {
  label: string;
  run(): void;
}

export interface ContextMenuOptions {
  host: HTMLElement;
  /** What it is about, for those who cannot see it. */
  label: string;
  entries: readonly MenuEntry[];
  /** In the window, px. */
  at: { x: number; y: number };
  /** With a key the first entry has the focus at once. */
  by: 'mouse' | 'touch' | 'keys';
  onClose(): void;
}

/** A menu where the reader has pressed. */
export class ContextMenu {
  readonly #element = element('div', { class: 'context-menu', role: 'menu', tabindex: -1 });
  readonly #entries: readonly MenuEntry[];
  readonly #buttons: HTMLButtonElement[];
  readonly #abort = new AbortController();
  readonly #before: Element | null;
  readonly #onClose: () => void;

  constructor({ host, label, entries, at, by, onClose }: ContextMenuOptions) {
    this.#entries = entries;
    this.#onClose = onClose;
    const menu = this.#element;
    menu.setAttribute('aria-label', label);
    this.#buttons = entries.map(({ label }) =>
      element('button', { type: 'button', role: 'menuitem', tabindex: -1 }, label),
    );
    menu.append(...this.#buttons);
    host.append(menu);
    this.#before = focusedBeside(menu);
    const { width, height } = menu.getBoundingClientRect();
    const around = host.getBoundingClientRect();
    const place = beside(
      { width, height },
      { left: at.x, top: at.y, width: 0, height: 0 },
      roomOf(host),
    );
    menu.style.left = `${place.left - around.left}px`;
    menu.style.top = `${place.top - around.top}px`;
    (by === 'keys' ? this.#buttons[0]! : menu).focus({ preventScroll: true });

    const { signal } = this.#abort;
    const close = () => this.close();
    // The finger is still down. When it is lifted, that is not to be a click on what is under it.
    if (by === 'touch')
      window.addEventListener('touchend', (event) => event.preventDefault(), {
        capture: true,
        passive: false,
        once: true,
        signal,
      });
    closeOutside(menu, () => this.close(false), signal);
    window.addEventListener('wheel', close, { capture: true, passive: true, signal });
    window.addEventListener('scroll', close, { capture: true, passive: true, signal });
    window.addEventListener('resize', close, { signal });
    window.addEventListener('blur', close, { signal });
    menu.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
    menu.addEventListener('keydown', (event) => this.#onKey(event), { signal });
    menu.addEventListener('keyup', (event) => event.stopPropagation(), { signal });
    menu.addEventListener(
      'pointermove',
      ({ target }) => (target as Element).closest('button')?.focus({ preventScroll: true }),
      { signal },
    );
    menu.addEventListener('pointerleave', () => menu.focus({ preventScroll: true }), { signal });
    menu.addEventListener(
      'click',
      ({ target }) => {
        const entry = this.#entries[this.#buttons.indexOf(target as HTMLButtonElement)];
        if (!entry) return;
        this.close();
        // Within the click, so that a field can bring up the keyboard of a phone.
        entry.run();
      },
      { signal },
    );
  }

  /** @param refocus gives the focus back to what had it */
  close(refocus = true): void {
    if (this.#abort.signal.aborted) return;
    this.#abort.abort();
    const had = this.#element.contains(focusedBeside(this.#element));
    this.#element.remove();
    if ((refocus || had) && this.#before instanceof HTMLElement)
      this.#before.focus({ preventScroll: true });
    this.#onClose();
  }

  #onKey(event: KeyboardEvent): void {
    // The cabinet has its own use for these keys.
    event.stopPropagation();
    if (event.key === 'Tab' || event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }
    const { length } = this.#buttons;
    const at = this.#buttons.indexOf(focusedBeside(this.#element) as HTMLButtonElement);
    const to = {
      ArrowDown: (at + 1) % length,
      ArrowUp: (Math.max(at, 0) + length - 1) % length,
      Home: 0,
      End: length - 1,
    }[event.key];
    const lettered = () =>
      [...this.#entries.keys()]
        .map((i) => (at + 1 + i) % length)
        .find((i) => this.#entries[i]!.label.toLowerCase().startsWith(event.key.toLowerCase()));
    const plain = event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey;
    const next = to ?? (plain ? lettered() : undefined);
    if (next === undefined) return;
    event.preventDefault();
    this.#buttons[next]!.focus({ preventScroll: true });
  }
}
