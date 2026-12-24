import { headingOf, sectionAt, type Folios, type LayoutSummary } from '@turner/reading';
import type { SoundMode } from '@turner/reading/sound';
import { element } from './dom.ts';

export interface ControlHandlers {
  contents(): void;
  view(): void;
  /** Left out where the light cannot be seen to change. */
  light?: (() => void) | undefined;
  sound(): void;
  type(): void;
  /** Called when the reader lets go of the scrubber. */
  seek(leavesTurned: number): void;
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
  readonly #marks = element('div', { class: 'marks' });
  readonly #range = element('input', {
    type: 'range',
    min: 0,
    max: 1,
    value: 0,
    'aria-label': 'Place in the book',
  });
  readonly #chapter = element('span', { class: 'chapter' });
  readonly #folio = element('span', { class: 'folio' });
  #layout: { summary: LayoutSummary; folios: Folios } | undefined;
  #scrubbing = false;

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

    this.#range.addEventListener('input', () => {
      this.#scrubbing = true;
      this.#describe(this.#range.valueAsNumber);
    });
    this.#range.addEventListener('change', () => {
      this.#scrubbing = false;
      handlers.seek(this.#range.valueAsNumber);
    });

    this.element.append(
      element('div', { class: 'scrubber' }, this.#marks, this.#range),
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

  setLayout(summary: LayoutSummary, folios: Folios): void {
    this.#layout = { summary, folios };
    this.#range.max = String(summary.pageCount / 2);
    this.#marks.replaceChildren(
      ...summary.toc.map(({ pageIndex }) =>
        element('i', { style: `--at: ${pageIndex / summary.pageCount}` }),
      ),
    );
    this.#describe(this.#range.valueAsNumber);
  }

  setSpread(leavesTurned: number): void {
    if (this.#scrubbing) return;
    this.#range.value = String(leavesTurned);
    this.#describe(leavesTurned);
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

  #describe(leavesTurned: number): void {
    if (!this.#layout) return;
    const { summary, folios } = this.#layout;
    const section = sectionAt(summary.toc, 2 * leavesTurned);
    const chapter = section ? headingOf(section) : '';
    const pages = folios.describeSpread(leavesTurned) ?? '';
    this.#chapter.textContent = chapter;
    this.#folio.textContent = pages;
    this.#range.setAttribute(
      'aria-valuetext',
      [chapter, pages && `pages ${pages}`].filter(Boolean).join(', ') || 'Front matter',
    );
  }
}

export function button(label: string, title: string): HTMLButtonElement {
  return element('button', { type: 'button', title }, label);
}
