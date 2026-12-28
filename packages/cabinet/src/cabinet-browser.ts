import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import { EventDispatcher, type PerspectiveCamera } from 'three';
import type { CabinetScene } from './cabinet-scene.ts';
import type {
  CabinetBrowserEventMap,
  CabinetItem,
  CabinetPlace,
  CabinetTarget,
  TakenNotebook,
} from './types.ts';

export interface CabinetBrowserOptions {
  cabinet: CabinetScene;
  camera: PerspectiveCamera;
  /** Receives pointer and keyboard input. */
  element: HTMLElement;
  /** Called when a note is chosen, in place of taking it out. */
  onSelect?: (bookId: string, drawerId: string) => void;
}

/** Moves the reader from the cabinets to a drawer and a folder, and back. Counterpart of `ShelfBrowser`. */
export abstract class CabinetBrowser extends EventDispatcher<CabinetBrowserEventMap> {
  enabled = true;

  constructor(_options: CabinetBrowserOptions) {
    super();
  }

  abstract get place(): CabinetPlace;
  /** The notebook in the hand, if this browser took it. */
  abstract get taken(): TakenNotebook | null;
  /** What there is to choose at this level, in order. */
  abstract get items(): CabinetItem[];
  abstract resize(): void;
  abstract home(immediate?: boolean): void;
  /** Goes to a drawer or folder. False if there is no such thing. */
  abstract go(place: CabinetPlace, options?: { immediate?: boolean }): boolean;
  /** One level up. False if there is none. */
  abstract back(): boolean;
  /** Brings something at the current level into view and points at it, as the keyboard does. */
  abstract point(target: CabinetTarget | null): void;
  /** The same as a click on it. */
  abstract choose(target: CabinetTarget): void;
  /** Goes to the folder that a note is in, by default in the drawer that is open if it is there. */
  abstract show(bookId: string, options?: { drawerId?: string; immediate?: boolean }): void;
  /** Where a notebook is held up to the camera, in world space and a standing book's axes. */
  abstract presentation(size: BookSize): Pose;
  /** Takes a notebook out and holds it up, from wherever the reader is. */
  abstract take(
    bookId: string,
    options?: { drawerId?: string; immediate?: boolean },
  ): TakenNotebook;
  /** Returns the notebook in the hand to its folder. */
  abstract putBack(from?: Pose): Promise<void>;
  /** Moves the camera. Call once a frame, before `CabinetScene.update`. Returns true if it moved. */
  abstract update(dt: number): boolean;
  abstract dispose(): void;
}
