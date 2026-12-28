import type { ShelfBook } from '@turner/core';
import type { SoundMode } from '@turner/reading/sound';
import type { Mood } from '@turner/scene';
import { SHELF_OPTIONS, shelfStep, type ShelfChoices, type ShelfOption } from '../arrangement.ts';
import { type Surroundings, SURROUNDINGS, surroundings } from '../surroundings.ts';
import { type Way, WAYS } from '../way.ts';
import type { Wording } from '../wording.ts';
import { Catalogue } from './catalogue.ts';
import { button, SOUND_NAMES } from './controls.ts';
import { element } from './dom.ts';
import { Finder } from './finder.ts';
import { Panel } from './panel.ts';
import { ScaleRow } from './scale-row.ts';

export interface ShelfHandlers {
  canRead(book: ShelfBook): boolean;
  search(query: string): ShelfBook[];
  consider(book: ShelfBook | null): void;
  choose(book: ShelfBook): void;
  arrange(option: ShelfOption, by: 1 | -1): void;
  /** Reads at the desk rather than by the shelves, or the reverse. Left out where there is no choice. */
  way?: (() => void) | undefined;
  /** Shows the room around the bookcases, or only them. Left out where there is no choice. */
  setting?: (() => void) | undefined;
  light(): void;
  sound(): void;
}

/** What is written about the shelves and beneath them. */
export class ShelfInterface {
  readonly finder: Finder;
  readonly #catalogue: Catalogue;
  readonly #caption = element('p', { class: 'caption', 'aria-hidden': 'true' });
  readonly #panel: Panel;
  readonly #rows: ScaleRow[];
  readonly #way: ScaleRow | undefined;
  readonly #setting: ScaleRow | undefined;
  readonly #arrange: HTMLButtonElement;
  readonly #light = button('Light', 'Time of day');
  readonly #sound = button('Sound', 'Sound');
  readonly #soundName = element('span', { class: 'setting' });
  readonly #bar: HTMLElement;
  readonly #root: HTMLElement;

  constructor(root: HTMLElement, handlers: ShelfHandlers, wording: Wording) {
    this.#root = root;
    const { label, title } = wording.options;
    this.#panel = new Panel('arrange', label);
    this.#arrange = button(label, title);
    this.finder = new Finder(handlers, wording.find);
    this.#catalogue = new Catalogue(handlers, wording.list);
    this.#rows = SHELF_OPTIONS.map(
      (option) => new ScaleRow(option, (by) => handlers.arrange(option, by)),
    );
    this.#panel.element.append(...this.#rows.map((row) => row.element));
    if (handlers.way) {
      this.#way = new ScaleRow(WAYS, handlers.way);
      this.#panel.element.append(this.#way.element);
    }
    if (handlers.setting) {
      this.#setting = new ScaleRow(surroundings(wording.alone), handlers.setting);
      this.#panel.element.append(this.#setting.element);
    }
    this.#arrange.setAttribute('aria-controls', 'arrange');
    this.#arrange.addEventListener('click', () => this.showPanel(!this.#panel.open));
    this.#light.addEventListener('click', handlers.light);
    this.#sound.addEventListener('click', handlers.sound);
    this.#sound.append(' ', this.#soundName);
    this.#bar = element(
      'div',
      { class: 'shelf-bar', role: 'group', 'aria-label': 'Library' },
      this.finder.element,
      element('div', { class: 'toggles' }, this.#arrange, this.#light, this.#sound),
    );
    root.append(this.#catalogue.element, this.#caption, this.#panel.element, this.#bar);
    this.showPanel(false);
  }

  /** Stands back while a book is in the reader's hands. */
  set hidden(hidden: boolean) {
    if (hidden) this.showPanel(false);
    for (const part of [this.#bar, this.#catalogue.element]) part.inert = hidden;
    this.#root.toggleAttribute('data-reading', hidden);
  }

  get panelOpen(): boolean {
    return this.#panel.open;
  }

  showPanel(open: boolean): void {
    this.#panel.open = open;
    this.#arrange.setAttribute('aria-expanded', String(open));
  }

  setBooks(books: readonly ShelfBook[]): void {
    this.#catalogue.setBooks(books);
  }

  setChoices(choices: ShelfChoices): void {
    SHELF_OPTIONS.forEach((option, i) => this.#rows[i]!.show(shelfStep(choices, option)));
  }

  setWay(way: Way): void {
    this.#way?.show(WAYS.steps.findIndex(({ value }) => value === way));
  }

  setSurroundings(setting: Surroundings): void {
    this.#setting?.show(SURROUNDINGS.indexOf(setting));
  }

  setMood(mood: Mood): void {
    this.#light.setAttribute('aria-label', `Light: ${mood}`);
  }

  setSound(mode: SoundMode): void {
    this.#sound.dataset.sound = mode;
    this.#sound.setAttribute('aria-label', `Sound: ${SOUND_NAMES[mode]}`);
    this.#soundName.textContent = SOUND_NAMES[mode];
  }

  /** Names a book, or with null none. */
  setCaption(book: ShelfBook | null): void {
    this.#caption.toggleAttribute('data-shown', book !== null);
    if (book) {
      this.#caption.replaceChildren(
        element('b', {}, book.title),
        ...(book.author ? [element('span', {}, book.author)] : []),
      );
    }
  }

  /** `x` and `y` from 0 to 1 across the picture: a point that the caption is to stand above. */
  placeCaption(x: number, y: number): void {
    const { offsetWidth: width, offsetHeight: height } = this.#caption;
    const { clientWidth, clientHeight } = this.#root;
    const left = Math.min(clientWidth - width - 8, Math.max(8, x * clientWidth - width / 2));
    const top = Math.max(8, y * clientHeight - height);
    this.#caption.style.translate = `${left}px ${top}px`;
  }

  dispose(): void {
    for (const part of [this.#catalogue.element, this.#caption, this.#panel.element, this.#bar])
      part.remove();
  }
}
