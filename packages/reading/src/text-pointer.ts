import type { PagePlace } from '@turner/book';

/** How a press on the text was made. */
export interface TextPress {
  /** Goes on from where the selection began, as with Shift. */
  extend: boolean;
  /** With a finger, which has no Shift and hides what it is on. */
  touch: boolean;
  /** A finger that stayed where it was, for the word under it. */
  held: boolean;
  /** When, on the clock of `performance.now()`, ms. */
  time: number;
}

export interface TextPointerHandlers {
  /** The place in the window if there is text to write in and no page to be turned there. */
  textAt(x: number, y: number): PagePlace | null;
  /** The same for words that a click follows somewhere: only what is more than a click is for the text there. */
  linkAt(x: number, y: number): PagePlace | null;
  /** The nearest place on the open pages, and which way on from them the pointer is beyond their edge, or 0. */
  placeNear(x: number, y: number): { place: PagePlace; beyond: 1 | -1 | 0 } | null;
  press(at: PagePlace, how: TextPress): void;
  drag(at: PagePlace): void;
  /** Goes on selecting on the page after, or before, those in view. */
  dragOn(direction: 1 | -1): void;
  release(): void;
  /** No page is in the air. */
  isStill(): boolean;
  /** The pointer is for the text from now on, whatever else has begun with it. */
  take(): void;
  /** The key that gives the pages to the pointer has been pressed or let go. */
  onKey(): void;
}

const APPLE = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * With this key held, a drag turns pages also where they can be written on. On a Mac Control makes a click one of the
 * right button; elsewhere Alt belongs to the browser's menu or moves the window, and the Windows key to the system.
 */
const TURN_KEY = {
  isHeld: (event: { metaKey: boolean; ctrlKey: boolean }): boolean =>
    APPLE ? event.metaKey : event.ctrlKey,
};

/** A finger that stays this long selects, ms, unless it has moved this far, px. */
const HOLD = 450;
const SLOP = 7;
/** A mouse that has moved this far from a link selects its words, px: less than ends a click on it. */
const PULL = 5;
/** A selection held beyond the edge of the pages turns to the next after this, and from there to another after that, ms. */
const PAUSE = 800;
const ANOTHER = 1300;
const TICK = 100;

/** The pointer on pages that are written on: a mouse or a pen selects by dragging, a finger after resting. */
export class TextPointer {
  /** Whether the pointer is to have the pages as if nobody wrote: `TURN_KEY` is held. */
  turning = false;
  #pointerId: number | undefined;
  #resting: { event: PointerEvent; timer: ReturnType<typeof setTimeout> } | undefined;
  /** A mouse on a link, which may yet begin to select. */
  #pulling: { event: PointerEvent; at: PagePlace } | undefined;
  #turn: { direction: 1 | -1; timer: ReturnType<typeof setInterval> } | undefined;
  /** The page has just been turned for a pointer that is still beyond the edge. */
  #waits = false;
  readonly #abort = new AbortController();

  constructor(
    private readonly element: HTMLElement,
    private readonly handlers: TextPointerHandlers,
  ) {
    // Capturing on the window comes before whatever listens to the element.
    const options = { capture: true, signal: this.#abort.signal };
    window.addEventListener('pointerdown', this.#onDown, options);
    window.addEventListener('pointermove', this.#onMove, options);
    for (const type of ['pointerup', 'pointercancel'] as const)
      window.addEventListener(type, this.#onUp, options);
    for (const type of ['keydown', 'keyup'] as const)
      window.addEventListener(type, (event) => this.#setTurning(event), options);
    window.addEventListener('blur', () => this.#setTurning(NO_KEYS), options);
  }

  /** Text is being selected. */
  get active(): boolean {
    return this.#pointerId !== undefined;
  }

  dispose(): void {
    this.#abort.abort();
    this.#stopResting();
    this.#stopTurn();
  }

  /** Lets go of a selection that has nobody to write in it any more. */
  cancel(): void {
    this.#stopResting();
    this.#stopTurn();
    this.#pulling = undefined;
    this.#pointerId = undefined;
  }

  #setTurning(event: { metaKey: boolean; ctrlKey: boolean }): void {
    const turning = TURN_KEY.isHeld(event);
    if (turning === this.turning) return;
    this.turning = turning;
    this.handlers.onKey();
  }

  readonly #onDown = (event: PointerEvent): void => {
    // A second finger makes it a pinch.
    this.#stopResting();
    this.#pulling = undefined;
    if (this.active || event.target !== this.element) return;
    if (!event.isPrimary || event.button !== 0) return;
    this.#setTurning(event);
    const text = this.handlers.textAt(event.clientX, event.clientY);
    const at = text ?? this.handlers.linkAt(event.clientX, event.clientY);
    if (!at) return;
    if (event.pointerType !== 'touch') {
      if (text) this.#begin(event, at, false);
      else this.#pulling = { event, at };
      return;
    }
    const timer = setTimeout(() => {
      this.#resting = undefined;
      this.#begin(event, at, true);
    }, HOLD);
    this.#resting = { event, timer };
  };

  #begin(event: PointerEvent, at: PagePlace, held: boolean): void {
    this.#pointerId = event.pointerId;
    this.#waits = false;
    this.handlers.take();
    // Synthetic events have no pointer to capture.
    try {
      this.element.setPointerCapture(event.pointerId);
    } catch {
      /* the drag still works within the window */
    }
    this.handlers.press(at, {
      extend: event.shiftKey && !held,
      touch: held,
      held,
      time: event.timeStamp,
    });
  }

  readonly #onMove = (event: PointerEvent): void => {
    if (event.buttons === 0) this.#setTurning(event);
    const { clientX, clientY, pointerId } = event;
    if (this.#resting && pointerId === this.#resting.event.pointerId) {
      const { clientX: x, clientY: y } = this.#resting.event;
      if (Math.hypot(clientX - x, clientY - y) > SLOP) this.#stopResting();
    }
    if (this.#pulling && pointerId === this.#pulling.event.pointerId) {
      const { event: pressed, at } = this.#pulling;
      if (Math.hypot(clientX - pressed.clientX, clientY - pressed.clientY) > PULL) {
        this.#pulling = undefined;
        this.#begin(pressed, at, false);
      }
    }
    if (pointerId !== this.#pointerId) return;
    // Nothing is to be had from the pages while one is in the air.
    const near = this.handlers.placeNear(clientX, clientY);
    if (!near) return;
    const { place, beyond } = near;
    if (beyond !== this.#turn?.direction) this.#stopTurn();
    if (!beyond) this.#waits = false;
    else if (!this.#turn) this.#turnAfter(PAUSE, beyond);
    if (!this.#waits) this.handlers.drag(place);
  };

  #turnAfter(pause: number, direction: 1 | -1): void {
    let left = pause;
    const timer = setInterval(() => {
      // Pages in the air are not looked at yet.
      left = this.handlers.isStill() ? left - TICK : ANOTHER;
      if (left > 0) return;
      left = ANOTHER;
      this.#waits = true;
      this.handlers.dragOn(direction);
    }, TICK);
    this.#turn = { direction, timer };
  }

  readonly #onUp = (event: PointerEvent): void => {
    if (event.pointerId === this.#resting?.event.pointerId) this.#stopResting();
    this.#pulling = undefined;
    if (event.pointerId !== this.#pointerId) return;
    this.#stopTurn();
    this.#pointerId = undefined;
    this.handlers.release();
  };

  #stopResting(): void {
    clearTimeout(this.#resting?.timer);
    this.#resting = undefined;
  }

  #stopTurn(): void {
    clearInterval(this.#turn?.timer);
    this.#turn = undefined;
  }
}

const NO_KEYS = { metaKey: false, ctrlKey: false };
