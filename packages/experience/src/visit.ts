import type { CoverArt, ShelfBook } from '@turner/core';
import {
  DISSOLVE,
  type LayoutService,
  newPose,
  openText,
  type ReadingOptions,
  ReadingSession,
  type ReadingText,
  type TypeChoices,
} from '@turner/reading';
import { toReader, type TakenBook } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';
import type { LibraryStage } from './library-stage.ts';

/** Finds the page to open at, once the printed numbers are known. */
export type StartAt = NonNullable<ReadingOptions['startAt']>;

export interface VisitOptions {
  stage: LibraryStage;
  book: ShelfBook;
  text: ReadingText;
  type: TypeChoices;
  layouts: LayoutService;
  /** Artwork for boards of another size, for type of another size. */
  coverFor: NonNullable<ReadingOptions['coverFor']>;
  /** The book is in the reader's hands from here on, though still on its way. */
  onSession(session: ReadingSession): void;
  startAt?: StartAt;
  onLink?: ((href: string) => void) | undefined;
}

/** A book is out of the bookcase when all of it is this far in front, cm. */
const CLEAR = 1;

/**
 * One book's time off the shelf. The shelf takes it out and begins to turn it; once it is clear of its
 * neighbours a real book takes over, in the same place and at the same speed, and is carried to the
 * reader. The way back is the same, and every part of it can be broken off at any moment.
 */
export class Visit {
  readonly book: ShelfBook;
  session: ReadingSession | undefined;
  /** Resolves when the book is the shelf's again, though it may still be sliding in. */
  readonly over: Promise<void>;

  readonly #options: VisitOptions;
  readonly #taken: TakenBook;
  readonly #layout: ReturnType<typeof openText>;
  /** Where the shelf has the book, or would have it. */
  readonly #place = newPose();
  readonly #out = new Vector3();
  readonly #front: number;
  #cover: Awaited<ReturnType<TakenBook['artwork']>> | undefined;
  #finish!: () => void;
  #held = false;
  #released = false;
  #leaving = false;
  #returned = false;

  constructor(options: VisitOptions) {
    this.#options = options;
    this.book = options.book;
    this.over = new Promise((resolve) => (this.#finish = resolve));
    const { stage, book } = options;
    const { arrangement } = stage.shelf;
    const placement = stage.shelf.placement(book.id)!;
    const bookcase = arrangement.bookcases.find(({ index }) => index === placement.bookcase)!;
    this.#out.set(Math.sin(bookcase.rotation), 0, Math.cos(bookcase.rotation));
    this.#front =
      this.#out.x * bookcase.x + this.#out.z * bookcase.z + arrangement.spec.shelfDepth + CLEAR;

    // Everything at once: the text is set while the book is on its way.
    this.#layout = openText(options.layouts, options.text, options.type);
    this.#taken = stage.browser.take(book.id);
    void this.#taken.settled.then(() => (this.#held = true));
    Object.assign(this.#place.size, this.#taken.size);
    this.#taken.artwork().then(
      (cover) => (this.#cover = cover),
      (error: unknown) => {
        console.error(error);
        this.leave();
      },
    );
    this.#follow();
  }

  get leaving(): boolean {
    return this.#leaving;
  }

  /** Whether the shelves can be seen. */
  get needsShelf(): boolean {
    return this.session?.needsHost ?? true;
  }

  /** Call after the shelf has moved. False if the last picture should stay up. */
  step(dt: number): boolean {
    this.#follow();
    if (!this.session) {
      if (this.#leaving || !this.#cover || !this.#isClear()) return true;
      this.#begin(this.#cover);
    }
    const { session } = this;
    const presentable = session!.step(dt);
    const apart = session!.distance > DISSOLVE;
    if (!this.#leaving && apart && !this.#released) {
      this.#released = true;
      this.#taken.release();
    }
    if (this.#leaving && !apart) this.#giveBack();
    return presentable;
  }

  /** Shuts the book and returns it to its place. */
  leave(): void {
    if (this.#leaving) return;
    this.#leaving = true;
    const { session } = this;
    if (!session) {
      this.#layout.close();
      this.#giveBack();
      this.#finish();
      return;
    }
    void session.leaveTo(this.#place).then((there) => {
      if (!there) return;
      this.#giveBack();
      this.#end();
    });
  }

  /** Leaves everything as it is. */
  dispose(): void {
    this.#leaving = true;
    if (this.session) this.#end();
    else this.#layout.close();
  }

  #begin(cover: CoverArt): void {
    const { stage, layouts, coverFor, text, type, startAt, onLink, onSession } = this.#options;
    const session = new ReadingSession({
      text,
      type,
      cover,
      coverFor,
      layouts,
      layout: this.#layout,
      stage: 'air',
      host: {
        renderer: stage.renderer,
        camera: stage.camera,
        element: stage.canvas,
        standIn: true,
      },
      ...(startAt ? { startAt } : {}),
      ...(onLink ? { onLink } : {}),
    });
    this.session = session;
    onSession(session);
    void session.arriveFrom(this.#place, { open: true });
  }

  #giveBack(): void {
    if (this.#returned) return;
    this.#returned = true;
    void this.#options.stage.browser.putBack();
    this.#follow();
  }

  #end(): void {
    this.session?.dispose();
    this.session = undefined;
    this.#finish();
  }

  #follow(): void {
    const { position, quaternion } = this.#place;
    if (this.#returned) {
      const pose = this.#options.stage.shelf.poseOf(this.book.id);
      if (pose) toReader(pose, this.#taken.size, this.#place);
    } else {
      position.copy(this.#taken.position);
      quaternion.copy(this.#taken.quaternion);
    }
  }

  /** Whether all of the book is in front of the bookcase, where nothing can hide it. */
  #isClear(): boolean {
    if (this.#held) return true;
    const { position, quaternion, size } = this.#place;
    turn.copy(quaternion);
    const reach = (x: number, y: number, z: number) =>
      axis.set(x, y, z).applyQuaternion(turn).dot(this.#out);
    const thick = reach(0, size.thickness, 0);
    const nearest =
      position.dot(this.#out) +
      Math.min(0, thick) -
      Math.abs(reach(size.width / 2, 0, 0)) -
      Math.abs(reach(0, 0, size.height / 2));
    return nearest > this.#front;
  }
}

const axis = new Vector3();
const turn = new Quaternion();
