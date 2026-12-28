import type { BookSize, ShelfBook } from '@turner/core';
import type { Filing } from '@turner/library';
import type { Mood, Pose } from '@turner/shelf';
import { EventDispatcher, Group, type Raycaster, type Texture, type Vector3 } from 'three';
import type {
  CabinetEventMap,
  CabinetSceneOptions,
  CabinetTarget,
  CabinetView,
  TakenNotebook,
} from './types.ts';

const unbuilt = (): never => {
  throw new Error('The filing cabinet has not been built yet');
};

/** Filing cabinets with what is in them, the room and its light, in centimetres. Counterpart of `ShelfScene`. */
export abstract class CabinetScene extends EventDispatcher<CabinetEventMap> {
  readonly object = new Group();
  /** Resolves once wood, typefaces and labels are there. Needs `update` to be called. */
  readonly ready: Promise<void> = Promise.resolve();
  /** Movements become short glides, and the air is still. Follows the system preference. */
  reducedMotion = false;
  /** Leaves as much time as possible to others who draw, by painting more slowly. */
  hurried = false;

  constructor(_options: CabinetSceneOptions) {
    super();
    unbuilt();
  }

  abstract get filing(): Filing;
  /** Out of the cabinets, into the room, and how far from the wall an open drawer reaches, cm. */
  abstract get outward(): Vector3;
  abstract get front(): number;
  abstract get statistics(): Record<string, number>;
  abstract get environment(): Texture | null;
  abstract get environmentIntensity(): number;
  abstract get mood(): Mood;
  abstract setMood(mood: Mood, options?: { immediate?: boolean }): void;
  /** The same drawers and folders, by their ids, stay open. */
  abstract setFiling(filing: Filing, books: readonly ShelfBook[]): void;
  abstract book(bookId: string): ShelfBook | undefined;
  /** Notebooks are all of one format; thickness follows the length of the note. */
  abstract sizeOf(bookId: string): BookSize | undefined;
  /** The first drawer and folder that a note is in, or its folder in the given drawer. */
  abstract placeOf(
    bookId: string,
    drawerId?: string,
  ): { drawerId: string; folderId: string } | undefined;
  abstract pick(raycaster: Raycaster): CabinetTarget | null;
  abstract hover(target: CabinetTarget | null): void;
  /** Rolls a drawer out, and any other in; `null` shuts them all. */
  abstract pull(drawerId: string | null, options?: { immediate?: boolean }): void;
  /** Opens a folder of the open drawer and fans its notebooks out, or puts them back. */
  abstract open(folderId: string | null, options?: { immediate?: boolean }): void;
  /** @param to where to hold it, in world space and a standing book's axes */
  abstract take(bookId: string, options: { to: Pose; immediate?: boolean }): TakenNotebook;
  abstract putBack(bookId: string, options?: { from?: Pose }): Promise<void>;
  abstract carry(bookId: string, to: Pose): void;
  abstract show(bookId: string, visible: boolean): void;
  abstract poseOf(bookId: string): Pose | undefined;
  abstract update(dt: number, view: CabinetView): boolean;
  abstract dispose(): void;
}
