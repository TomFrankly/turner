import type { Folios, LayoutSummary } from '@turner/reading';
import { inWords, Timeline, type PlaceName, type Tick } from '../timeline.ts';
import { element } from './dom.ts';

export interface ScrubberHandlers {
  /** Called when the reader lets go, or presses a key. */
  seek(page: number): void;
  /** Whether the frame has room for one page only. */
  singlePage(): boolean;
  /** The pointer has come to the line, or left it. */
  engaged(engaged: boolean): void;
}

/** From the edge of the frame to the label, in pixels. */
const MARGIN = 6;
/** The line and its thumb reach this far up and down, in pixels. */
const THICK = 8;

/**
 * The line that stands for the whole book. A label over it says what a click would lead to. The range
 * serves the keyboard and assistive technology; the pointer is followed here, since a range can neither
 * show what lies under it nor be drawn to a chapter's start.
 */
export class Scrubber {
  readonly #marks = element('div', { class: 'marks' });
  readonly #marker = element('div', { class: 'marker' });
  readonly #range = element('input', {
    type: 'range',
    min: 0,
    max: 1,
    value: 0,
    'aria-label': 'Place in the book',
    'aria-valuetext': 'The type is being set',
    disabled: true,
  });
  readonly #chapter = element('b');
  readonly #pages = element('span');
  readonly #label = element(
    'div',
    { class: 'destination', 'aria-hidden': 'true' },
    this.#chapter,
    this.#pages,
  );
  readonly element = element(
    'div',
    { class: 'scrubber' },
    this.#marks,
    this.#marker,
    this.#range,
    this.#label,
  );
  readonly #handlers: ScrubberHandlers;
  readonly #resized = new ResizeObserver(([entry]) => {
    this.#width = entry!.contentRect.width;
    this.#drawTicks();
  });
  /** Of the line, in pixels, without asking for a layout. */
  #width = 0;
  #timeline: Timeline | undefined;
  #ticks: Tick[] = [];
  #page = 0;
  /** The pointer pressed on the line. */
  #held: number | undefined;
  #hovering = false;

  constructor(handlers: ScrubberHandlers) {
    this.#handlers = handlers;
    this.#resized.observe(this.#marks);
    this.#listenToPointer();
    const range = this.#range;
    range.addEventListener('input', () => {
      if (!this.#timeline) return;
      const page = this.#timeline.pageAt(range.valueAsNumber);
      this.#place(page);
      this.#point(page);
    });
    range.addEventListener('change', () => {
      if (this.#timeline) handlers.seek(this.#timeline.pageAt(range.valueAsNumber));
    });
    range.addEventListener('focus', () => this.#rest());
    range.addEventListener('blur', () => this.#rest());
  }

  /** Whether a height in the window is that of the line itself, and not of the room for a hand around it. */
  isOnLine(clientY: number): boolean {
    return Math.abs(clientY - this.#marks.getBoundingClientRect().bottom) <= THICK;
  }

  setLayout(summary: LayoutSummary, folios: Folios): void {
    this.#timeline = new Timeline(summary, folios, this.#handlers.singlePage());
    this.#range.disabled = false;
    this.#measure();
  }

  /** Shows where the book is open, and says what that is called. */
  setPage(page: number): PlaceName | undefined {
    this.#page = page;
    this.#refresh();
    if (this.#held === undefined) this.#place(page);
    if (!this.#hovering) this.#rest();
    return this.#timeline?.nameOf(page);
  }

  #listenToPointer(): void {
    const line = this.element;
    line.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'touch') this.#engage(true);
    });
    line.addEventListener('pointermove', (event) => {
      if (this.#hovering && (this.#held ?? event.pointerId) === event.pointerId)
        this.#follow(event);
    });
    line.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      line.setPointerCapture(event.pointerId);
      this.#held = event.pointerId;
      line.toggleAttribute('data-touch', event.pointerType === 'touch');
      this.#engage(true);
      this.#follow(event);
    });
    // Keeps the keys with whatever has them: afterwards the arrows should turn pages again.
    line.addEventListener('mousedown', (event) => event.preventDefault());
    line.addEventListener('pointerup', (event) => {
      if (event.pointerId !== this.#held) return;
      const page = this.#follow(event);
      this.#release(event);
      if (page !== undefined) this.#handlers.seek(page);
    });
    line.addEventListener('pointercancel', (event) => {
      if (event.pointerId !== this.#held) return;
      this.#release(event);
      this.#place(this.#page);
      this.#engage(false);
    });
    line.addEventListener('pointerleave', () => {
      if (this.#held === undefined) this.#engage(false);
    });
  }

  #release({ clientX, clientY, pointerId, pointerType }: PointerEvent): void {
    this.#held = undefined;
    this.element.releasePointerCapture(pointerId);
    const { left, right, top, bottom } = this.element.getBoundingClientRect();
    const over = clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
    if (pointerType === 'touch' || !over) this.#engage(false);
  }

  #engage(engaged: boolean): void {
    if (engaged === this.#hovering) return;
    this.#hovering = engaged;
    if (engaged) this.#refresh();
    else this.#rest();
    this.#handlers.engaged(engaged);
  }

  /** Label and marker to where the pointer is; the page that it is on. */
  #follow({ clientX }: PointerEvent): number | undefined {
    const { left, width } = this.#marks.getBoundingClientRect();
    const x = Math.max(0, Math.min(width, clientX - left));
    if (!this.#timeline) {
      this.#name({ chapter: 'Setting the type…', folio: '' }, x);
      return undefined;
    }
    const page = this.#timeline.pageUnder(x, width, this.#ticks);
    this.#point(page, x);
    if (this.#held !== undefined) this.#place(page);
    return page;
  }

  /** With no pointer about, the label stays only for the keyboard. */
  #rest(): void {
    if (this.#hovering) return;
    if (this.#range.matches(':focus-visible')) this.#point(this.#page);
    else delete this.element.dataset.shown;
  }

  /** Marks a page and names it, over the pointer if there is one. */
  #point(page: number, x?: number): void {
    const timeline = this.#timeline;
    if (!timeline) return;
    const at = timeline.shareOf(page);
    this.element.style.setProperty('--there', String(at));
    this.#name(timeline.nameOf(page), x ?? at * this.#width);
  }

  #name(name: PlaceName, x: number): void {
    this.#chapter.textContent = name.chapter;
    this.#pages.textContent = inWords(name);
    const frame = this.element.offsetParent?.getBoundingClientRect();
    const { left } = this.#marks.getBoundingClientRect();
    const width = this.#label.offsetWidth;
    const start = this.element.getBoundingClientRect().left;
    let at = left + x - width / 2;
    if (frame) at = Math.max(frame.left + MARGIN, Math.min(at, frame.right - MARGIN - width));
    this.#label.style.translate = `${at - start}px`;
    this.element.dataset.shown = '';
  }

  /** Moves the bead. */
  #place(page: number): void {
    const timeline = this.#timeline;
    if (!timeline) return;
    this.#range.value = String(timeline.leavesTo(page));
    this.#range.setAttribute('aria-valuetext', this.#words(page));
    this.element.style.setProperty('--here', String(timeline.shareOf(page)));
  }

  #words(page: number): string {
    const name = this.#timeline!.nameOf(page);
    return [name.chapter, inWords(name)].filter(Boolean).join(', ');
  }

  /** The frame may have changed its shape, and with it how many pages are seen at once. */
  #refresh(): void {
    const timeline = this.#timeline;
    if (!timeline || timeline.singlePage === this.#handlers.singlePage()) return;
    this.#timeline = new Timeline(timeline.summary, timeline.folios, !timeline.singlePage);
    this.#measure();
  }

  #measure(): void {
    const { length, step } = this.#timeline!;
    this.#range.max = String(length);
    this.#range.step = String(step);
    this.#place(this.#page);
    this.#drawTicks();
  }

  #drawTicks(): void {
    const width = this.#width;
    if (!this.#timeline || width === 0) return;
    this.#ticks = this.#timeline.ticks(width);
    this.#marks.replaceChildren(
      ...this.#ticks.map(({ at }) => element('i', { style: `--at: ${at}` })),
    );
  }
}
