import type { BookSize, ShelfBook } from '@turner/core';
import type { NotebookDimensions } from '@turner/cover';
import type { Filing } from '@turner/library';
import type { Quality } from '@turner/scene';
import type { ArtworkSource, Mood, RenewPicture } from '@turner/shelf';
import type { NotebookArt } from './notes.ts';
import type { PerspectiveCamera, Quaternion, Vector3, WebGLRenderer } from 'three';

export interface CabinetSceneOptions {
  filing: Filing;
  /** The notes that the filing speaks of. */
  books: readonly ShelfBook[];
  /** Finished fronts, for notes that have them. */
  artwork?: ArtworkSource;
  /** Asked when the picture of an icon cannot be fetched, with the id of the note or of the drawer. */
  renewIcon?: RenewPicture;
  /** `room` is a panelled library; `plain` a bare wall, with little to download. */
  setting?: 'room' | 'plain';
  mood?: Mood;
  quality?: Quality;
  /** Size of the picture in CSS pixels, which decides how high the cabinets are. A `CabinetBrowser` sees to it. */
  viewport?: { width: number; height: number };
}

/** What a frame is drawn with. */
export interface CabinetView {
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
}

/** Something that can be pointed at. */
export type CabinetTarget =
  | { kind: 'drawer'; drawerId: string }
  | { kind: 'folder'; drawerId: string; folderId: string }
  | { kind: 'notebook'; drawerId: string; folderId: string; bookId: string };

/** Where the reader is: before the cabinets, over an open drawer, or at an open folder. */
export type CabinetPlace =
  | { level: 'room' }
  | { level: 'drawer'; drawerId: string }
  | { level: 'folder'; drawerId: string; folderId: string };

export type CabinetLevel = CabinetPlace['level'];

/** One thing to choose at the current level, for a list beside the picture. */
export interface CabinetItem {
  target: CabinetTarget;
  /** Title of the tag, range of the folder or title of the note. */
  label: string;
  /** Notes in the drawer or folder; 1 for a note. */
  count: number;
  /** On screen now, at least in part. */
  inView: boolean;
}

/** A notebook in the hand, or on its way there. The counterpart of `TakenBook` in `@turner/shelf`. */
export interface TakenNotebook {
  book: ShelfBook;
  size: BookSize;
  drawerId: string;
  /**
   * World pose of the middle of the back cover, with +x to the fore-edge, +y out of the front cover and +z
   * to the foot, as a `BookObject` lies. Follows the notebook until `release`.
   */
  position: Vector3;
  quaternion: Quaternion;
  binding: 'coil';
  /** Of the stand-in. A `BookObject` with these measurements covers it exactly. */
  dimensions: NotebookDimensions;
  /** CSS colour of the covers. */
  color: string;
  /** Resolves once the notebook has arrived where it is to be held. */
  settled: Promise<void>;
  /** The same design at reading resolution, for the covers of a `BookObject`. */
  artwork(): Promise<NotebookArt>;
  /** Stops drawing the notebook, once something else stands in its place. */
  release(): void;
}

export interface CabinetEventMap {
  /** `what` is pointed at. `anchor` is a point just above it, in world space, where a caption might stand. */
  hover: { what: CabinetTarget | null; label: string; book: ShelfBook | null; anchor: Vector3 };
  take: { book: ShelfBook };
  putback: { book: ShelfBook };
  /** Something heavy moves: for sounds. `strength` is 0 to 1. */
  motion: { kind: 'pull' | 'stop' | 'push' | 'shut' | 'folder' | 'riffle'; strength: number };
}

export interface CabinetBrowserEventMap {
  /** The reader wants to be rid of the notebook in the hand: Escape, or a click beside it. */
  dismiss: object;
  /** On the way to another level, drawer or folder. */
  placechange: { place: CabinetPlace };
}
