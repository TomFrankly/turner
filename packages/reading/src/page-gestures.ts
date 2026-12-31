export interface PageGestureHandlers {
  /** Whether a press here, px, is one for these gestures. */
  claims(x: number, y: number, touch: boolean): boolean;
  /** Whether a press that goes up or down is for them too. */
  takesAll(): boolean;
  /** Whether going this way from the page in view turns a leaf, rather than looks at the facing page. */
  turnsLeaf(direction: 1 | -1): boolean;
  advance(direction: 1 | -1): void;
  /** Offered a tap before it is taken to mean onward or back. True if it was for something else. */
  tap(x: number, y: number): boolean;
}

/** Movement that tells a drag from a tap, px. */
const SLOP = 7;
/**
 * A drag this long, as a share of the screen, turns the leaf. The spine is at the edge of the screen, so
 * unlike with both pages in view the leaf cannot be carried across it.
 */
const ENOUGH = 0.15;

/**
 * Taps and swipes where the paper cannot simply be taken by hand: on a screen that shows one page of the two, and near the
 * spine. A press is held back until its direction
 * is known: a swipe toward the facing page moves the view there, while a drag that would turn the leaf is
 * handed on to the book, from where it began, so that the paper is still taken by hand.
 */
export class PageGestures {
  #press: PointerEvent | undefined;
  /** A leaf being dragged: where from, which way, and how far it got, px. */
  #drag: { pointerId: number; from: number; direction: 1 | -1; furthest: number } | undefined;
  #handingOn = false;
  readonly #abort = new AbortController();

  constructor(
    private readonly canvas: HTMLElement,
    private readonly handlers: PageGestureHandlers,
  ) {
    // Capturing on the window comes before any listener on the canvas.
    const options = { capture: true, signal: this.#abort.signal };
    window.addEventListener('pointerdown', this.#onDown, options);
    window.addEventListener('pointermove', this.#onMove, options);
    window.addEventListener('pointerup', this.#onUp, options);
    window.addEventListener('pointercancel', () => (this.#press = this.#drag = undefined), options);
  }

  dispose(): void {
    this.#abort.abort();
  }

  /** Forgets a press that turned out to be for something else. */
  cancel(): void {
    this.#press = this.#drag = undefined;
  }

  readonly #onDown = (event: PointerEvent): void => {
    if (this.#handingOn) return;
    // A second finger makes it a pinch, which belongs to the camera.
    if (this.#press) return this.#handOn();
    if (event.target !== this.canvas || !event.isPrimary || event.button !== 0) return;
    if (!this.handlers.claims(event.clientX, event.clientY, event.pointerType === 'touch')) return;
    this.#press = event;
    event.stopImmediatePropagation();
  };

  readonly #onMove = (event: PointerEvent): void => {
    const drag = this.#drag;
    if (drag?.pointerId === event.pointerId) {
      drag.furthest = Math.max(drag.furthest, (drag.from - event.clientX) * drag.direction);
    }
    const press = this.#press;
    if (!press || event.pointerId !== press.pointerId) return;
    event.stopImmediatePropagation();
    const [dx, dy] = [event.clientX - press.clientX, event.clientY - press.clientY];
    if (Math.hypot(dx, dy) < SLOP) return;
    if (Math.abs(dy) > Math.abs(dx) && !this.handlers.takesAll()) return this.#handOn();
    const direction = dx < 0 ? 1 : -1;
    if (this.handlers.turnsLeaf(direction)) {
      this.#drag = { pointerId: press.pointerId, from: press.clientX, direction, furthest: 0 };
      this.#handOn();
    } else {
      this.#press = undefined;
      this.handlers.advance(direction);
    }
  };

  readonly #onUp = (event: PointerEvent): void => {
    const drag = this.#drag;
    if (drag?.pointerId === event.pointerId) {
      this.#drag = undefined;
      const distance = (drag.from - event.clientX) * drag.direction;
      if (distance > this.canvas.clientWidth * ENOUGH && distance > drag.furthest * 0.7) {
        // Once the book has let go of the leaf, and if it did not go over by itself.
        setTimeout(
          () => this.handlers.turnsLeaf(drag.direction) && this.handlers.advance(drag.direction),
        );
      }
      return;
    }
    const press = this.#press;
    if (!press || event.pointerId !== press.pointerId) return;
    this.#press = undefined;
    event.stopImmediatePropagation();
    if (this.handlers.tap(press.clientX, press.clientY)) return;
    const { left, width } = this.canvas.getBoundingClientRect();
    this.handlers.advance(press.clientX > left + width / 2 ? 1 : -1);
  };

  #handOn(): void {
    const press = this.#press!;
    this.#press = undefined;
    this.#handingOn = true;
    this.canvas.dispatchEvent(new PointerEvent('pointerdown', press));
    this.#handingOn = false;
  }
}
