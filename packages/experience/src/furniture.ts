import type { JacketArt, NotebookArt } from '@turner/book';
import type { BookDimensions, ShelfBook } from '@turner/core';
import type { JacketSize } from '@turner/reading';
import type { FurnitureSound } from '@turner/reading/sound';
import type { Mood } from '@turner/scene';
import type { Pose, ShelfView, TakenBook } from '@turner/shelf';
import type { NotebookDimensions } from '@turner/cover';
import type { Object3D, PerspectiveCamera, Vector3 } from 'three';
import type { Wording } from './wording.ts';
import type { WritingDesk } from './writing-desk.ts';

/** What stands above the thing under the pointer. `anchor` is a point just above it, in world space. */
export interface Caption {
  /** Of the book that it is about, if it is about one. */
  id?: string;
  title: string;
  detail?: string;
  anchor: Vector3;
}

/** One of the things that can be chosen where the reader is, for a list beside the picture. */
export interface Entry {
  label: string;
  /** Has the picture point at it. */
  consider(): void;
  choose(): void;
  /** Opens its menu. False if it has none. */
  menu?(): boolean;
}

/** The reader wants to know what can be done with a drawer. The place is in the window, px. */
export interface MenuRequest {
  drawerId: string;
  x: number;
  y: number;
  by: 'mouse' | 'touch' | 'keys';
}

export interface FurnitureEvents {
  /** The pointer is on something else, or with null on nothing. */
  caption(caption: Caption | null): void;
  /** The reader has gone to another place in it. */
  place(): void;
  /** @param seconds how long what is heard moves, if that is known */
  sound(kind: FurnitureSound, strength: number, seconds?: number): void;
  /**
   * The reader has taken a blank notebook, to begin a note in this drawer. Sent within the click, as the next is, so that
   * a field that gets the focus at once brings up the keyboard of a phone.
   */
  newNote?(drawerId: string, taken: Taken & { dimensions: NotebookDimensions }): void;
  /** The reader wants to write on the card of a drawer, or with null on that of one that nobody uses yet. */
  label?(drawerId: string | null): void;
  /** A press on that card, or a drag over it, in what is written there. */
  caret?(anchor: number, offset: number): void;
  menu?(request: MenuRequest): void;
  /** The reader wants another icon on the card of a drawer, or with null on the one that is being written on. */
  icon?(drawerId: string | null): void;
}

/** What the reader may add to it. */
export interface Offers {
  notes: boolean;
  drawers: boolean;
  names: boolean;
  icons: boolean;
}

/** A book in the hand, or on its way there; see `TakenBook`. */
export interface Taken extends Pick<
  TakenBook,
  'book' | 'size' | 'position' | 'quaternion' | 'settled' | 'release'
> {
  artwork(): Promise<JacketArt | NotebookArt>;
  /** Resolves when it is clear of everything around it, on its way to the hand. By default that is found out by `frontOf`. */
  lifted?: Promise<void>;
  /** Where it belongs now, in the axes of `position`, if it can be brought all the way there; also after `release`. */
  place?(): Pose | null;
}

/** The part of a `ShelfScene` that has nothing to do with shelves. */
export interface FurnitureScene {
  readonly object: Object3D;
  /** Resolves once the first picture is worth looking at. */
  readonly ready: Promise<void>;
  readonly statistics: object;
  readonly mood: Mood;
  /** Leaves as much time as possible to others who draw. */
  set hurried(hurried: boolean);
  setMood(mood: Mood, options?: { immediate?: boolean }): void;
  /** Where a book is, in world space and a standing book's axes. */
  poseOf(bookId: string): Pose | undefined;
  /** Moves a book that is in the hand along with it. */
  carry(bookId: string, to: Pose): void;
  /** Leaves a book out of the picture, or draws it again. */
  show(bookId: string, visible: boolean): void;
  /** True if there is something new to draw. */
  update(dt: number, view: ShelfView): boolean;
  dispose(): void;
}

/** The part of a `ShelfBrowser` that has nothing to do with shelves. */
export interface FurnitureBrowser {
  enabled: boolean;
  resize(): void;
  /** Moves the camera, before the scene is updated. True if it moved. */
  update(dt: number): boolean;
  /** Goes where a book can be seen. */
  show(bookId: string, options?: { immediate?: boolean }): void;
  /** Where a book of that size is held up to the reader. */
  presentation(size: Taken['size']): Pose;
  take(bookId: string, options?: { immediate?: boolean }): Taken;
  /**
   * @param from where it is now, in the axes of `Taken.position`; by default where it was held
   * @param options.landed it has been brought to its place already
   */
  putBack(from?: Pose, options?: { landed?: boolean }): Promise<void>;
  dispose(): void;
}

/** What keeps the books, and how the reader gets at them. */
export interface Furniture {
  readonly scene: FurnitureScene;
  readonly browser: FurnitureBrowser;
  readonly wording: Wording;
  /** A desk to read at, in the same room. */
  readonly desk?: WritingDesk;
  /** What is kept in it. */
  readonly binding: 'bound' | 'coil';
  /** Calls these from now on. */
  watch(events: FurnitureEvents): void;
  /** What there is to choose from here, in the order in which it stands. */
  entries(canRead: (book: ShelfBook) => boolean): Entry[];
  /** Shows other books, or the same in another order. */
  fill(books: readonly ShelfBook[]): void;
  /** Has the picture point at a book, wherever it is, or with null at nothing. */
  consider(bookId: string | null): void;
  /** The parts that the reader has gone into, from the outermost; none for furniture without any. */
  readonly within: readonly string[];
  /** Goes out of the innermost part. False if the reader is in none. */
  back(): boolean;
  /** Where the reader is, for `returnTo` after the page has been loaded again. */
  readonly place: unknown;
  /** Goes there at once, or as near as it still exists. True if it is all there. */
  returnTo(place: unknown): boolean;
  /** Goes where a book is in sight, before it is taken. Left out where taking it does that. */
  approach?(bookId: string): void;
  /** The physical book, given the number of its leaves if that is known. */
  dimensionsOf(book: ShelfBook, leafCount?: number): BookDimensions;
  /** Artwork for a book of another size. Without it that of a taken book serves for any. */
  coverFor?(book: ShelfBook, size: JacketSize): Promise<JacketArt | NotebookArt>;
  /** The plane beyond which nothing can hide a book that is being taken out: its normal, and how far along it. */
  frontOf(bookId: string): { out: Vector3; distance: number };
}

/** What a stage gives to the furniture on it. */
export interface Floor {
  camera: PerspectiveCamera;
  element: HTMLElement;
}
