import type { Pose } from '@turner/shelf';
import type { BookIcon, BookSize, ShelfBook } from '@turner/core';
import type { NotebookDimensions } from '@turner/cover';
import type { Filing } from '@turner/library';
import type { Quality } from '@turner/scene';
import type { ArtworkSource, Mood, RenewPicture } from '@turner/shelf';
import type { NotebookArt } from './notes.ts';
import type { Object3D, PerspectiveCamera, Quaternion, Vector3, WebGLRenderer } from 'three';

/** How an open folder is looked through: as a list with a pile beside it, or one by one like records in a crate. */
export type FolderView = 'contents' | 'flick';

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
  /** Default `contents`. */
  folderView?: FolderView;
  /** Offers a blank notebook in every folder, and in drawers without any. */
  canMakeNotes?: boolean;
  /** What the line of the blank notebook says in the list of a folder. */
  newNote?: string;
  /** Offers the blank cards of drawers that nobody uses yet. There is always one. */
  canMakeDrawers?: boolean;
  /** Offers the card of the open drawer, to be written anew. */
  canRename?: boolean;
  /** Offers the icon of a card that is being written on, or a place for one. */
  canSetIcons?: boolean;
  /** Drawers of tags have a menu: see `menu` of `CabinetBrowserEventMap`. */
  hasMenus?: boolean;
  /**
   * To read at: its top at y = 0, front toward +z. It is put into `CabinetScene.table`. Whoever has one also lights open
   * folders, as `CabinetScene.hanging` says; otherwise there is a lamp for them. Disposing of it is up to the caller.
   */
  desk?: Object3D;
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
  | { kind: 'notebook'; drawerId: string; folderId: string; bookId: string }
  /** The notebook to begin a new note in: of a folder, or of a drawer that has none. */
  | { kind: 'blank'; drawerId: string; folderId?: string }
  /** The card on the face of a drawer, or with null that of one nobody uses yet: `slot` says which of them, from 0. */
  | { kind: 'label'; drawerId: string | null; slot?: number };

/** Where the reader is: before the cabinets, over an open drawer, at an open folder, or close to the card of a drawer. */
export type CabinetPlace =
  | { level: 'room' }
  | { level: 'drawer'; drawerId: string }
  | { level: 'folder'; drawerId: string; folderId: string }
  | { level: 'label'; drawerId: string | null; slot?: number };

export type CabinetLevel = CabinetPlace['level'];

/** One thing to choose at the current level, for a list beside the picture. */
export interface CabinetItem {
  target: CabinetTarget;
  /** Title of the tag, range of the folder or title of the note; empty for what is blank. */
  label: string;
  /** Notes in the drawer or folder; 1 for a note. */
  count: number;
  /** On screen now, at least in part. */
  inView: boolean;
}

/** What is being written on the card of a drawer. */
export interface LabelDraft {
  /** Null for a drawer that nobody uses yet. */
  drawerId: string | null;
  text: string;
  /** Offsets in `text`, as those of an input: the same twice for a caret. */
  selection: readonly [from: number, to: number];
  /** CSS colour of the stripe. By default that of the drawer. */
  color?: string;
  /** By default that of the drawer. */
  icon?: BookIcon;
}

/** A part of the picture, in CSS pixels of the window. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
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
  /** cm/s, of `position`. */
  velocity: Vector3;
  /** Resolves once it is clear of all that was around it. Something else may stand in its place from then on. */
  lifted: Promise<void>;
  /** Resolves once the notebook has arrived where it is to be held. */
  settled: Promise<void>;
  /** Where it belongs now, with axes as above: on the pile of its folder, or between others. Null if nowhere. */
  place(): Pose | null;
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
  /**
   * Something moves: for sounds. `strength` is 0 to 1. `duration` in seconds: of `folder-home` from when a folder
   * goes in between its neighbours until it stands, and of `shuffle` from when a notebook is drawn out of the pile, as
   * somebody points at it in the list, until it lies on top.
   */
  motion: {
    kind: 'pull' | 'stop' | 'push' | 'shut' | 'folder' | 'folder-home' | 'riffle' | 'shuffle';
    strength: number;
    duration?: number;
  };
}

export interface CabinetBrowserEventMap {
  /** The reader wants to be rid of the notebook in the hand: Escape, or a click beside it. */
  dismiss: object;
  /** On the way to another level, drawer or folder. */
  placechange: { place: CabinetPlace };
  /**
   * The reader has taken the blank notebook, which `CabinetBrowser.putBack` returns. Its book has the id
   * `BLANK_NOTE` and no title, until `CabinetBrowser.adopt` says what it has become.
   */
  newnote: { drawerId: string; folderId?: string; taken: TakenNotebook };
  /**
   * The reader wants to write on a card, and is on the way to it. Sent within the click, so that an input that is
   * focused at once brings up the keyboard of a phone.
   */
  label: { drawerId: string | null };
  /**
   * The reader asks what can be done with a drawer: with the other mouse button, a long press, or the keyboard. `x` and
   * `y` are CSS pixels of the window.
   */
  menu: { drawerId: string; x: number; y: number; by: 'mouse' | 'touch' | 'keys' };
  /** A click on the icon of the card that is being written on, or on the place for one. */
  icon: { drawerId: string | null };
  /** While a draft is on the card: a click into it, or a drag over it. `anchor` is where the drag began. */
  caret: { anchor: number; offset: number };
}
