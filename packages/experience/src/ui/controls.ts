import type { Folios, LayoutSummary } from '@turner/reading';
import type { SoundMode } from '@turner/reading/sound';
import { element } from './dom.ts';
import { Scrubber, type ScrubberHandlers } from './scrubber.ts';

export interface ControlHandlers extends ScrubberHandlers {
  contents(): void;
  view(): void;
  /** Left out where the light cannot be seen to change. */
  light?: (() => void) | undefined;
  sound(): void;
  type(): void;
}

export const SOUND_NAMES: Record<SoundMode, string> = {
  off: 'off',
  pages: 'pages',
  room: 'pages and room',
};

/** The scrubber and a line of words beneath it. */
export class Controls {
  readonly element = element('div', {
    class: 'controls',
    role: 'group',
    'aria-label': 'Reading controls',
  });
  readonly contentsButton = button('Contents', 'Contents (C)');
  readonly typeButton = button('Type', 'Size and spacing of the type (T, + and −)');
  readonly #sound = button('Sound', 'Sound (S)');
  readonly #soundName = element('span', { class: 'setting' });
  readonly #scrubber: Scrubber;
  readonly #chapter = element('span', { class: 'chapter' });
  readonly #folio = element('span', { class: 'folio' });

  constructor(handlers: ControlHandlers) {
    this.contentsButton.setAttribute('aria-controls', 'contents');
    this.contentsButton.addEventListener('click', handlers.contents);
    this.#sound.addEventListener('click', handlers.sound);
    const view = button('View', 'Look closer or further away (V)');
    view.addEventListener('click', handlers.view);
    this.typeButton.setAttribute('aria-controls', 'type');
    this.typeButton.addEventListener('click', handlers.type);
    const toggles = element('div', { class: 'toggles' }, this.typeButton, view);
    if (handlers.light) {
      const light = button('Light', 'Time of day (L)');
      light.addEventListener('click', handlers.light);
      toggles.append(light);
    }
    this.#sound.append(' ', this.#soundName);
    toggles.append(this.#sound);

    this.#scrubber = new Scrubber(handlers);
    this.element.append(
      this.#scrubber.element,
      element(
        'div',
        { class: 'row' },
        element('div', {}, this.contentsButton),
        element('div', { class: 'place' }, this.#chapter, this.#folio),
        toggles,
      ),
    );
    this.setContentsOpen(false);
    this.setTypeOpen(false);
  }

  /**
   * Has the room around the line of the scrubber leave corners of pages below it to the canvas.
   *
   * @param isAtCorner whether a place in the window is at one
   */
  yieldTo(
    canvas: HTMLElement,
    isAtCorner: (x: number, y: number) => boolean,
    signal: AbortSignal,
  ): void {
    const line = this.#scrubber.element;
    const yields = ({ clientX: x, clientY: y }: PointerEvent) =>
      !this.#scrubber.isOnLine(y) && isAtCorner(x, y);
    const options = { capture: true, signal };
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.buttons !== 0 || event.pointerType === 'touch') return;
        const { left, right, top, bottom } = line.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        const over = x >= left && x <= right && y >= top && y <= bottom;
        this.element.toggleAttribute('data-yields', over && yields(event));
      },
      options,
    );
    // A finger comes without having been seen before.
    line.addEventListener(
      'pointerdown',
      (event) => {
        if (!yields(event)) return;
        event.stopImmediatePropagation();
        canvas.dispatchEvent(new PointerEvent('pointerdown', event));
      },
      options,
    );
  }

  setLayout(summary: LayoutSummary, folios: Folios): void {
    this.#scrubber.setLayout(summary, folios);
  }

  setPage(page: number): void {
    const { chapter = '', folio = '' } = this.#scrubber.setPage(page) ?? {};
    this.#chapter.textContent = chapter;
    this.#folio.textContent = folio;
  }

  setSound(mode: SoundMode): void {
    this.#sound.dataset.sound = mode;
    this.#sound.setAttribute('aria-label', `Sound: ${SOUND_NAMES[mode]}`);
    this.#soundName.textContent = SOUND_NAMES[mode];
  }

  setContentsOpen(open: boolean): void {
    this.contentsButton.setAttribute('aria-expanded', String(open));
  }

  setTypeOpen(open: boolean): void {
    this.typeButton.setAttribute('aria-expanded', String(open));
  }
}

export function button(label: string, title: string): HTMLButtonElement {
  return element('button', { type: 'button', title }, label);
}
