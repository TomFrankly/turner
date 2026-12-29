import { dress } from './look.ts';

export type End = 'from' | 'to';

export interface HandleHost {
  /** The finger on a handle is at the line that this place in the window is on, px. */
  drag(end: End, x: number, y: number): void;
  release(): void;
}

/** The knobs at the two ends of a selection that a finger made. */
export class Handles {
  readonly #knobs: Record<End, HTMLElement>;

  constructor(parent: Node, host: HandleHost) {
    const knob = (end: End): HTMLElement => {
      const made = document.createElement('div');
      made.className = `turner-writing-knob ${end}`;
      // It does nothing that Shift and the arrow keys do not.
      made.setAttribute('aria-hidden', 'true');
      // The kit closes its menus at a press anywhere else.
      made.dataset.parasolMenu = '';
      made.hidden = true;
      /** From the finger to the line that the knob hangs on, px. */
      let reach = { x: 0, y: 0 };
      made.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        made.setPointerCapture(event.pointerId);
        const { left, width, top } = made.getBoundingClientRect();
        reach = { x: left + width / 2 - event.clientX, y: top - LINE - event.clientY };
      });
      made.addEventListener('mousedown', (event) => event.preventDefault());
      made.addEventListener('pointermove', (event) => {
        if (!made.hasPointerCapture(event.pointerId)) return;
        // Dragged past the other end, it goes on as that one.
        host.drag(end, event.clientX + reach.x, event.clientY + reach.y);
      });
      for (const type of ['pointerup', 'pointercancel'] as const)
        made.addEventListener(type, () => host.release());
      parent.appendChild(made);
      dress(made);
      return made;
    };
    this.#knobs = { from: knob('from'), to: knob('to') };
  }

  /** Hangs them under the ends of the selection, px, or takes away those that have no place. */
  show(places: Partial<Record<End, { x: number; y: number } | null>>): void {
    for (const end of ['from', 'to'] as const) {
      const knob = this.#knobs[end];
      const at = places[end];
      knob.hidden = !at;
      if (at) knob.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
    }
  }

  dispose(): void {
    for (const knob of Object.values(this.#knobs)) knob.remove();
  }
}

/** From the foot of a line to about its middle, px. */
const LINE = 8;
