import type { FolderView } from '@turner/cabinet';
import type { ShelfBook } from '@turner/core';
import type { SoundMode } from '@turner/reading/sound';
import type { Mood } from '@turner/scene';
import { shelfStep, type ShelfChoices, type ShelfOption } from '../arrangement.ts';
import { type Surroundings, SURROUNDINGS, surroundings } from '../surroundings.ts';
import { FOLDER_VIEWS, folderViews, type Way, WAYS, ways } from '../way.ts';
import type { Wording } from '../wording.ts';
import type { Caption, Entry } from '../furniture.ts';
import { Catalogue } from './catalogue.ts';
import { button, SOUND_NAMES } from './controls.ts';
import { element } from './dom.ts';
import { Finder } from './finder.ts';
import { Panel } from './panel.ts';
import { ScaleRow } from './scale-row.ts';
import { Whereabouts } from './whereabouts.ts';

export interface ShelfHandlers {
  search(query: string): ShelfBook[];
  consider(book: ShelfBook | null): void;
  choose(book: ShelfBook): void;
  /** One step out of the drawer or folder that the reader is in. */
  back(): void;
  arrange(option: ShelfOption, by: 1 | -1): void;
  /** Reads at the desk rather than by the shelves, or the reverse. Left out where there is no choice. */
  way?: (() => void) | undefined;
  /** Lays an open folder out in the other way. Left out where there are no folders. */
  folders?: (() => void) | undefined;
  /** Shows the room around the bookcases, or only them. Left out where there is no choice. */
  setting?: (() => void) | undefined;
  light(): void;
  sound(): void;
}

/** What is written about the shelves and beneath them. */
export class ShelfInterface {
  readonly finder: Finder;
  readonly #catalogue: Catalogue;
  readonly #whereabouts: Whereabouts;
  readonly #options: readonly ShelfOption[];
  readonly #caption = element('p', { class: 'caption', 'aria-hidden': 'true' });
  readonly #panel: Panel;
  readonly #rows: ScaleRow[];
  readonly #way: ScaleRow | undefined;
  readonly #folders: ScaleRow | undefined;
  readonly #setting: ScaleRow | undefined;
  readonly #arrange: HTMLButtonElement;
  readonly #light = button('Light', 'Time of day');
  readonly #sound = button('Sound', 'Sound');
  readonly #soundName = element('span', { class: 'setting' });
  readonly #bar: HTMLElement;
  readonly #root: HTMLElement;

  /** @param options what can be chosen about the way in which things stand */
  constructor(
    root: HTMLElement,
    handlers: ShelfHandlers,
    wording: Wording,
    options: readonly ShelfOption[],
  ) {
    this.#root = root;
    this.#options = options;
    this.#whereabouts = new Whereabouts(handlers.back);
    const { label, title } = wording.options;
    this.#panel = new Panel('arrange', label);
    this.#arrange = button(label, title);
    this.finder = new Finder(handlers, wording.find);
    this.#catalogue = new Catalogue(wording.list, () => handlers.consider(null));
    this.#rows = options.map(
      (option) => new ScaleRow(option, (by) => handlers.arrange(option, by)),
    );
    this.#panel.element.append(...this.#rows.map((row) => row.element));
    if (handlers.way) {
      this.#way = new ScaleRow(ways(wording.near), handlers.way);
      this.#panel.element.append(this.#way.element);
    }
    if (handlers.folders) {
      this.#folders = new ScaleRow(folderViews, handlers.folders);
      this.#panel.element.append(this.#folders.element);
    }
    if (handlers.setting) {
      this.#setting = new ScaleRow(surroundings(wording.alone), handlers.setting);
      this.#panel.element.append(this.#setting.element);
    }
    this.#arrange.hidden = this.#panel.element.childElementCount < 2;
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
    root.append(
      this.#whereabouts.element,
      this.#catalogue.element,
      this.#caption,
      this.#panel.element,
      this.#bar,
    );
    this.showPanel(false);
  }

  /** Stands back while a book is in the reader's hands. */
  set hidden(hidden: boolean) {
    if (hidden) this.showPanel(false);
    for (const part of [this.#bar, this.#catalogue.element, this.#whereabouts.element])
      part.inert = hidden;
    this.#root.toggleAttribute('data-reading', hidden);
  }

  get panelOpen(): boolean {
    return this.#panel.open;
  }

  showPanel(open: boolean): void {
    this.#panel.open = open;
    this.#arrange.setAttribute('aria-expanded', String(open));
  }

  setEntries(entries: readonly Entry[], elsewhere = false): void {
    this.#catalogue.setEntries(entries, elsewhere);
  }

  setWhereabouts(within: readonly string[]): void {
    this.#whereabouts.show(within);
    // Paper reaches down to the bar then, and is not to be shaded.
    this.#bar.toggleAttribute('data-bare', within.length > 1);
  }

  setChoices(choices: ShelfChoices): void {
    this.#options.forEach((option, i) => this.#rows[i]!.show(shelfStep(choices, option)));
  }

  setWay(way: Way): void {
    this.#way?.show(WAYS.indexOf(way));
  }

  setFolderView(view: FolderView): void {
    this.#folders?.show(FOLDER_VIEWS.indexOf(view));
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

  /** Names what is pointed at, or with null nothing. */
  setCaption(caption: Omit<Caption, 'anchor'> | null): void {
    this.#caption.toggleAttribute('data-shown', caption !== null);
    if (caption) {
      const { title, detail } = caption;
      this.#caption.replaceChildren(
        element('b', {}, title),
        ...(detail ? [element('span', {}, detail)] : []),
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
    for (const part of [
      this.#whereabouts.element,
      this.#catalogue.element,
      this.#caption,
      this.#panel.element,
      this.#bar,
    ])
      part.remove();
  }
}
