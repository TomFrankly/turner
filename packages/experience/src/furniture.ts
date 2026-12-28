import type { ShelfBook } from '@turner/core';
import type { Mood } from '@turner/scene';
import type { Pose, ShelfView, TakenBook } from '@turner/shelf';
import type { Object3D, PerspectiveCamera, Vector3 } from 'three';
import type { Wording } from './wording.ts';

/** What the reader is told of under the pointer. `anchor` is a point just above it, in world space. */
export interface HoverEvent {
  book: ShelfBook | null;
  anchor: Vector3;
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
  hover(bookId: string | null): void;
  /** Where a book is, in world space and a standing book's axes. */
  poseOf(bookId: string): Pose | undefined;
  /** Moves a book that is in the hand along with it. */
  carry(bookId: string, to: Pose): void;
  /** Leaves a book out of the picture, or draws it again. */
  show(bookId: string, visible: boolean): void;
  /** True if there is something new to draw. */
  update(dt: number, view: ShelfView): boolean;
  addEventListener(type: 'hover', listener: (event: HoverEvent) => void): void;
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
  presentation(size: TakenBook['size']): Pose;
  take(bookId: string, options?: { immediate?: boolean }): TakenBook;
  putBack(): Promise<void>;
  dispose(): void;
}

/** What keeps the books, and how the reader gets at them. */
export interface Furniture {
  readonly scene: FurnitureScene;
  readonly browser: FurnitureBrowser;
  readonly wording: Wording;
  /** In the order in which they stand. */
  readonly books: ShelfBook[];
  /** Shows other books, or the same in another order. */
  fill(books: readonly ShelfBook[]): void;
  /** The plane beyond which nothing can hide a book that is being taken out: its normal, and how far along it. */
  frontOf(bookId: string): { out: Vector3; distance: number };
}

/** What a stage gives to the furniture on it. */
export interface Floor {
  camera: PerspectiveCamera;
  element: HTMLElement;
}
