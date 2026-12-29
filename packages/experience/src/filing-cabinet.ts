import {
  CabinetBrowser,
  type CabinetItem,
  type CabinetPlace,
  CabinetScene,
  type CabinetSceneOptions,
  type CabinetTarget,
} from '@turner/cabinet';
import type { BookDimensions, ShelfBook } from '@turner/core';
import { designNotebook, notebookDimensions } from '@turner/cover';
import { estimatePageCount, type Filing } from '@turner/library';
import type { Vector3 } from 'three';
import type { Entry, Floor, Furniture, FurnitureBrowser, FurnitureEvents } from './furniture.ts';
import { CABINET_WORDING } from './wording.ts';

/** A notebook is clear of the cabinets when all of it is this far in front of an open drawer, cm. */
const CLEAR = 1;
/** Drawers do not roll for every letter that is typed in the search, but once the reader pauses, ms. */
const PAUSE = 450;

export interface FilingCabinetOptions extends Omit<CabinetSceneOptions, 'filing'> {
  /** Asked anew each time the cabinet is filled. */
  filing(): Filing;
  onSelect(bookId: string): void;
}

/** Filing cabinets, with every note in a folder of one or more drawers. */
export class FilingCabinet implements Furniture {
  readonly scene: CabinetScene;
  readonly browser: FurnitureBrowser;
  readonly wording = CABINET_WORDING;
  readonly binding = 'coil';
  readonly #browser: CabinetBrowser;
  readonly #options: FilingCabinetOptions;
  #pause: ReturnType<typeof setTimeout> | undefined;

  constructor({ camera, element }: Floor, options: FilingCabinetOptions) {
    const { filing, onSelect, ...rest } = options;
    this.#options = options;
    this.scene = new CabinetScene({ ...rest, filing: filing() });
    this.#browser = new CabinetBrowser({ cabinet: this.scene, camera, element, onSelect });
    this.browser = this.#browser;
  }

  watch({ caption, place, sound }: FurnitureEvents): void {
    this.scene.addEventListener('hover', ({ what, label, book, anchor }) => {
      if (!what) return caption(null);
      const detail = book ? designNotebook(book).words.date : notes(this.#countOf(what));
      caption({ ...(book && { id: book.id }), title: label, ...(detail && { detail }), anchor });
    });
    this.scene.addEventListener('motion', ({ kind, strength }) => sound(kind, strength));
    this.#browser.addEventListener('placechange', place);
  }

  entries(canRead: (book: ShelfBook) => boolean): Entry[] {
    return this.#browser.items.map((item) => ({
      label: this.#describe(item, canRead),
      consider: () => this.#browser.point(item.target),
      choose: () => this.#browser.choose(item.target),
    }));
  }

  fill(books: readonly ShelfBook[]): void {
    this.scene.setFiling(this.#options.filing(), books);
  }

  consider(bookId: string | null): void {
    clearTimeout(this.#pause);
    if (!bookId) this.#browser.point(null);
    else this.#pause = setTimeout(() => this.#pointTo(bookId), PAUSE);
  }

  get within(): string[] {
    const { place } = this;
    if (place.level === 'room') return [];
    const drawer = this.#drawer(place.drawerId);
    const folder =
      place.level === 'folder' && drawer?.folders.find(({ id }) => id === place.folderId);
    return [drawer?.title ?? '', ...(folder ? [folder.label] : [])];
  }

  back(): boolean {
    return this.#browser.back();
  }

  get place(): CabinetPlace {
    return this.#browser.place;
  }

  returnTo(place: unknown): boolean {
    const { level, drawerId, folderId } = (place ?? {}) as Record<string, unknown>;
    if (typeof drawerId !== 'string') return true;
    const inFolder = level === 'folder' && typeof folderId === 'string';
    if (inFolder && this.#browser.go({ level, drawerId, folderId }, { immediate: true }))
      return true;
    const there = this.#browser.go({ level: 'drawer', drawerId }, { immediate: true });
    return there && !inFolder;
  }

  frontOf(): { out: Vector3; distance: number } {
    const { outward, front } = this.scene;
    return { out: outward, distance: front + CLEAR };
  }

  dimensionsOf(book: ShelfBook, leafCount?: number): BookDimensions {
    const { taken } = this.#browser;
    // The first one bound has to cover the one that was drawn, whatever was thought of its length.
    if (leafCount === undefined && taken?.book.id === book.id) return taken.dimensions;
    return notebookDimensions(leafCount ?? Math.ceil(estimatePageCount(book) / 2));
  }

  #pointTo(bookId: string): void {
    if (!this.browser.enabled) return;
    this.#browser.show(bookId);
    const { place } = this;
    if (place.level === 'folder') this.#browser.point({ kind: 'notebook', ...place, bookId });
  }

  #describe({ target, label, count }: CabinetItem, canRead: (book: ShelfBook) => boolean): string {
    if (target.kind !== 'notebook') return `${label}, ${target.kind}, ${notes(count)}`;
    const book = this.scene.book(target.bookId);
    return `${label}${!book || canRead(book) ? '' : ' (cover only)'}`;
  }

  #drawer(id: string) {
    return this.scene.filing.drawers.find((drawer) => drawer.id === id);
  }

  #countOf(target: CabinetTarget): number {
    const drawer = this.#drawer(target.drawerId);
    if (target.kind === 'drawer') return drawer?.count ?? 0;
    if (target.kind === 'notebook') return 1;
    return drawer?.folders.find(({ id }) => id === target.folderId)?.bookIds.length ?? 0;
  }
}

const notes = (count: number) => (count === 1 ? '1 note' : `${count || 'no'} notes`);
