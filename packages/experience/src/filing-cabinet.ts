import {
  CabinetBrowser,
  type CabinetItem,
  type CabinetPlace,
  CabinetScene,
  type CabinetSceneOptions,
  type CabinetTarget,
  type FolderView,
  type LabelDraft,
} from '@turner/cabinet';
import type { BookDimensions, ShelfBook } from '@turner/core';
import { designNotebook, notebookDimensions } from '@turner/cover';
import { estimatePageCount, type Filing } from '@turner/library';
import type { Vector3 } from 'three';
import type {
  Entry,
  Floor,
  Furniture,
  FurnitureBrowser,
  FurnitureEvents,
  Offers,
} from './furniture.ts';
import type { Box } from './ui/popup.ts';
import { CABINET_WORDING } from './wording.ts';
import { WritingDesk, type WritingDeskOptions } from './writing-desk.ts';

/** A notebook is clear of the cabinets when all of it is this far in front of an open drawer, cm. */
const CLEAR = 1;
/** Drawers do not roll for every letter that is typed in the search, but once the reader pauses, ms. */
const PAUSE = 450;

export interface FilingCabinetOptions extends Omit<CabinetSceneOptions, 'filing'> {
  /** Asked anew each time the cabinet is filled. */
  filing(): Filing;
  onSelect(bookId: string): void;
  writingDesk: Pick<WritingDeskOptions, 'shadowMap' | 'lit' | 'onSwitch'>;
}

export { DrawerLabel } from './drawer-label.ts';
export { DrawerMenu } from './drawer-menu.ts';
export { NewNote } from './new-note.ts';

/** Filing cabinets, with every note in a folder of one or more drawers. */
export class FilingCabinet implements Furniture {
  readonly scene: CabinetScene;
  readonly browser: FurnitureBrowser;
  readonly desk: WritingDesk;
  readonly wording = CABINET_WORDING;
  readonly binding = 'coil';
  readonly #browser: CabinetBrowser;
  readonly #options: FilingCabinetOptions;
  #offers: Offers = { notes: false, drawers: false, names: false, icons: false };
  #askIcon: FurnitureEvents['icon'];
  #pause: ReturnType<typeof setTimeout> | undefined;

  constructor({ camera, element }: Floor, options: FilingCabinetOptions) {
    const { filing, onSelect, writingDesk, ...rest } = options;
    this.#options = options;
    // First, so that a click on its lamp is no click on the cabinet.
    this.desk = new WritingDesk({ ...writingDesk, camera, element });
    this.scene = new CabinetScene({ ...rest, filing: filing(), desk: this.desk });
    this.desk.surroundings = this.scene;
    void this.scene.ready.then(() => this.desk.load());
    this.#browser = new CabinetBrowser({ cabinet: this.scene, camera, element, onSelect });
    this.browser = this.#browser;
  }

  watch({ caption, place, sound, newNote, label, caret, menu, icon }: FurnitureEvents): void {
    this.scene.addEventListener('hover', ({ what, label, book, anchor }) => {
      if (!what) return caption(null);
      const detail = book?.title ? designNotebook(book).words.date : this.#detailOf(what);
      const title = this.#nameOf(what, label);
      caption({ ...(book?.title && { id: book.id }), title, ...(detail && { detail }), anchor });
    });
    this.scene.addEventListener('motion', ({ kind, strength, duration }) =>
      sound(kind, strength, duration),
    );
    this.#browser.addEventListener('placechange', place);
    this.#browser.addEventListener('newnote', ({ drawerId, taken }) => newNote?.(drawerId, taken));
    this.#browser.addEventListener('label', ({ drawerId }) => label?.(drawerId));
    this.#browser.addEventListener('caret', ({ anchor, offset }) => caret?.(anchor, offset));
    this.#browser.addEventListener('menu', (request) => menu?.(request));
    this.#browser.addEventListener('icon', ({ drawerId }) => icon?.(drawerId));
    this.#askIcon = icon;
    this.#browser.addEventListener('dismiss', () => {
      if (this.isLettering) this.back();
    });
  }

  /** What the reader is offered besides looking at things. */
  set offers(offers: Offers) {
    const { notes, drawers, names, icons } = (this.#offers = offers);
    this.scene.canMakeNotes = notes;
    this.scene.canMakeDrawers = drawers;
    this.scene.canRename = names;
    this.scene.canSetIcons = icons;
    this.scene.hasMenus = names || icons;
  }

  get offers(): Offers {
    return this.#offers;
  }

  set view(view: FolderView) {
    this.scene.folderView = view;
  }

  /** Whether the reader is close to the card of a drawer, to write on it. */
  get isLettering(): boolean {
    return this.place.level === 'label';
  }

  get drawerCount(): number {
    return this.scene.filing.drawers.length;
  }

  titleOf(drawerId: string | null): string {
    return (drawerId !== null && this.#drawer(drawerId)?.title) || '';
  }

  /** The emoji on its card, if it has one. */
  iconOf(drawerId: string): string | undefined {
    const icon = this.#drawer(drawerId)?.icon;
    return icon && 'emoji' in icon ? icon.emoji : undefined;
  }

  /** Where its card is in the window, from the icon on; null out of sight. With null of the drawer that is being named. */
  cardOnScreen(drawerId: string | null): Box | null {
    const its = this.#browser.cardOnScreen(drawerId);
    if (!its) return null;
    const { left } = its.icon;
    return { ...its.card, left, width: its.card.left + its.card.width - left };
  }

  /** Has the reader write on the card of a drawer. */
  write(drawerId: string): boolean {
    return this.#browser.write(drawerId);
  }

  setLabelDraft(draft: LabelDraft | null): void {
    this.scene.setLabelDraft(draft);
  }

  goTo(drawerId: string): void {
    this.#browser.go({ level: 'drawer', drawerId });
  }

  /** Takes the blank notebook of the drawer that the reader is at. False if there is none. */
  newNote(): boolean {
    return this.#browser.newNote();
  }

  /** What has been written in the notebook in the hand is this note, wherever that is filed. */
  adopt(book: ShelfBook): void {
    this.#browser.adopt(book);
  }

  entries(canRead: (book: ShelfBook) => boolean): Entry[] {
    return this.#browser.items.flatMap((item) => {
      const { target } = item;
      const consider = () => this.#browser.point(target);
      const drawerId = target.kind === 'blank' ? null : target.drawerId;
      const entry: Entry = {
        label: this.#describe(item, canRead),
        consider,
        choose: () => this.#browser.choose(target),
        ...((target.kind === 'drawer' || target.kind === 'label') &&
          drawerId !== null && { menu: () => this.#browser.openMenu(drawerId) }),
      };
      if (target.kind !== 'label' || drawerId === null || !this.#offers.icons) return [entry];
      const choose = () => this.#askIcon?.(drawerId);
      return [entry, { label: `Change the icon of the drawer ${item.label}`, consider, choose }];
    });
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
    if (place.drawerId === null) return [NEW_DRAWER];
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
    if (target.kind === 'blank') return NEW_NOTE;
    if (target.kind === 'label')
      return target.drawerId === null ? NEW_DRAWER : `Rename the drawer ${label}`;
    if (target.kind !== 'notebook') return `${label}, ${target.kind}, ${notes(count)}`;
    const book = this.scene.book(target.bookId);
    return `${label}${!book || canRead(book) ? '' : ' (cover only)'}`;
  }

  #nameOf(target: CabinetTarget, label: string): string {
    if (target.kind === 'blank') return NEW_NOTE;
    if (target.kind !== 'label') return label;
    return target.drawerId === null ? NEW_DRAWER : 'Rename';
  }

  #drawer(id: string) {
    return this.scene.filing.drawers.find((drawer) => drawer.id === id);
  }

  /** What there is to say about it, beside its name. */
  #detailOf(target: CabinetTarget): string {
    if (target.kind === 'notebook' || target.kind === 'blank' || target.kind === 'label') return '';
    const drawer = this.#drawer(target.drawerId);
    if (target.kind === 'drawer') return notes(drawer?.count ?? 0);
    return notes(drawer?.folders.find(({ id }) => id === target.folderId)?.bookIds.length ?? 0);
  }
}

const NEW_NOTE = 'New note';
const NEW_DRAWER = 'New drawer';
const notes = (count: number) => (count === 1 ? '1 note' : `${count || 'no'} notes`);
