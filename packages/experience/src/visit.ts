import type { ShelfBook } from '@turner/core';
import {
  type ClosedBookPose,
  copyPose,
  type JourneyOptions,
  type Layout,
  type LayoutService,
  newPose,
  type ReadingOptions,
  type ReadingSession,
  type ReadingStudio,
  type ReadingText,
  type TypeChoices,
} from '@turner/reading';
import type { BookBinding } from '@turner/book';
import type { Study } from '@turner/scene/study';
import type { Preparation } from '@turner/scene/warm-up';
import { toReader } from '@turner/shelf';
import { Color, Quaternion, Vector3 } from 'three';
import type { Carry } from './carry.ts';
import type { DeskRoom } from './desk-room.ts';
import type { Furniture, Taken } from './furniture.ts';
import type { LibraryStage } from './library-stage.ts';
import type { Passage } from './passage.ts';
import type { WritingDesk } from './writing-desk.ts';

/** Finds the page to open at, once the printed numbers are known. */
export type StartAt = NonNullable<ReadingOptions['startAt']>;

/** What a book is read with, whichever it is. */
export interface Equipment {
  bench: typeof import('./bench.ts');
  studio: ReadingStudio;
  layouts: LayoutService;
}

export interface VisitOptions {
  stage: LibraryStage;
  /** The book, if the reader has already taken it. */
  taken?: Taken;
  /** It stays shut and close by for the time being, for something to be written on its cover. */
  lettering?: boolean;
  /** Its artwork has come. */
  onCover?(cover: Awaited<ReturnType<Taken['artwork']>>): void;
  /** Where to read, if not in the air before the shelves: in a room of its own, or at a desk in the same one. */
  desk?: DeskRoom | WritingDesk | undefined;
  /** The book leaves the shelf without waiting for this. */
  equipment: Promise<Equipment>;
  /** Whether the studio is ready. The book stays on its way, or in the hand, until it is. */
  rehearsed(): boolean;
  book: ShelfBook;
  text: ReadingText;
  type: TypeChoices;
  /** Artwork for boards of another size, for type of another size. */
  coverFor?: ReadingOptions['coverFor'];
  /** The book slides along its shelf, or comes to rest there, so many seconds from now. */
  hear(kind: 'slide' | 'rest', after: number): void;
  /** The book is in the reader's hands from here on, though still on its way. */
  onSession(session: ReadingSession): void;
  /** Something without which it cannot be shown was not to be had. */
  onFailure(error: unknown): void;
  startAt?: StartAt;
  /** The book is open already, for a reader who comes back to it: nothing moves, and it is not in another room. */
  open?: boolean;
  onLink?: ((href: string) => void) | undefined;
}

interface Bound {
  session: ReadingSession;
  /** Where it is to be read, if at the desk. */
  study: Study | undefined;
  carry: Carry | undefined;
  introduced: boolean;
}

/** Seconds after which the reader begins to turn to the desk, with the book not yet quite in the hand. */
const TURN_AT = 0.72;
/** How long the book is held up at most for a desk that is still being brought in, s. */
const WAIT = 20;
/** Time in a frame for sending its cover to the graphics card, ms. */
const UPLOAD = 3;
/** What falls on a book just off the shelf, as the reader's own light has to begin. */
const LIGHT = {
  afternoon: { level: 1, color: new Color(1, 1, 1) },
  evening: { level: 0.6, color: new Color(1, 0.74, 0.5) },
};
/** How long before the book is back from the air the shelf begins to take it, s. */
const HAND_OVER = 0.45;

/**
 * One book's time off the shelf. The shelf takes it out and begins to turn it. Then a real book takes over
 * in the same place: in the air as soon as it is clear of its neighbours, or, on the way to a desk, while the
 * reader turns there. The way back is the same, and every part of it can be broken off at any moment.
 */
export class Visit {
  book: ShelfBook;
  session: ReadingSession | undefined;
  /** Resolves when the book is the shelf's again, though it may still be sliding in. */
  readonly over: Promise<void>;

  readonly #options: VisitOptions;
  readonly #taken: Taken;
  #equipment: Equipment | undefined;
  #layout: Layout | undefined;
  /** Where the shelf has the book, or would have it. */
  readonly #place = newPose();
  /** The same in the space of the room that the book is read in. */
  readonly #there = newPose();
  readonly #front: ReturnType<Furniture['frontOf']>;
  #cover: Awaited<ReturnType<Taken['artwork']>> | undefined;
  #printing: Preparation | undefined;
  #boards: BookBinding | undefined;
  /** In the state in which it will replace the shelf's own. */
  #bound: Bound | undefined;
  #passage: Passage | undefined;
  #carry: Carry | undefined;
  #time = 0;
  #finish!: () => void;
  #held = false;
  #lifted = false;
  /** Whether a notebook that goes back is brought to its place, or only before the eye. */
  #landing = false;
  #released = false;
  #leaving = false;
  #returned = false;

  constructor(options: VisitOptions) {
    this.#options = options;
    this.book = options.book;
    this.over = new Promise((resolve) => (this.#finish = resolve));
    const { stage, book } = options;
    this.#front = stage.furniture.frontOf(book.id);

    // Everything at once: the text is fetched and set while the book is on its way.
    if (typeof options.text.book === 'function') options.text.book().catch(() => {});
    options.equipment.then(
      (equipment) => {
        if (this.#leaving) return;
        this.#equipment = equipment;
        this.#layout = equipment.bench.openText(equipment.layouts, options.text, options.type);
        this.#print();
      },
      (error: unknown) => this.#leaving || options.onFailure(error),
    );
    this.#taken =
      options.taken ?? stage.browser.take(book.id, { immediate: options.open === true });
    if (!options.open) options.hear('slide', 0.3);
    void this.#taken.settled.then(() => (this.#held = true));
    void this.#taken.lifted?.then(() => (this.#lifted = true));
    Object.assign(this.#place.size, this.#taken.size);
    this.#taken.artwork().then(
      (cover) => {
        if (this.#leaving) return;
        this.#cover = cover;
        options.onCover?.(cover);
        this.#print();
      },
      (error: unknown) => this.#leaving || options.onFailure(error),
    );
    this.#follow();
  }

  get leaving(): boolean {
    return this.#leaving;
  }

  /** Whether the shelves can be seen. */
  get needsShelf(): boolean {
    const way = this.#passage ?? this.#carry;
    return way?.needsShelf ?? this.session?.needsHost ?? true;
  }

  /** In the hand, with nothing to do but wait for the desk. */
  get awaitsDesk(): boolean {
    return this.#held && !this.#bound && !this.session && this.#isDeskComing;
  }

  /** Whether a desk is where the reader is, or is going to be. */
  get atDesk(): boolean {
    return this.#passage !== undefined || this.#carry !== undefined;
  }

  /** The desk is in the room of the shelves, and all light changes there. Goes on with it for so many seconds. */
  linger(seconds: number): boolean {
    this.#carry?.linger(seconds);
    return this.#carry !== undefined;
  }

  /** Whether it is a blank one that nothing has become of yet. */
  get isLettering(): boolean {
    return this.#options.lettering === true && this.book === this.#options.book;
  }

  /** The book in hand is this one from now on, and there is nothing more to write on its cover. */
  adopt(book: ShelfBook): void {
    this.book = book;
    if (this.#carry) this.#carry.lettering = false;
  }

  /** Has the cover painted anew after `adopt`. */
  async redress(): Promise<void> {
    const cover = this.#cover;
    if (!cover || !('plastic' in cover)) return;
    try {
      const { front } = await this.#taken.artwork();
      const canvas = cover.front as OffscreenCanvas;
      canvas.getContext('2d')!.drawImage(front as OffscreenCanvas, 0, 0);
      this.session?.redress();
    } catch (error) {
      // It is right again once the notebook is back in its place.
      console.warn(error);
    }
  }

  /** The reader does not want to wait. False if the book is on no way that could be shorter. */
  hurry(): boolean {
    return this.#carry?.hurry() ?? false;
  }

  /** Whether the reader is on the way back from a desk in the same room, whatever the pointer may be on. */
  get isReturning(): boolean {
    return this.#leaving && this.#carry !== undefined;
  }

  /** Call before the shelf is moved. */
  prepare(dt: number): void {
    this.#passage?.advance(dt, this.session!.remaining);
  }

  /** Call after the shelf has moved. False if the last picture should stay up. */
  step(dt: number): boolean {
    this.#time += dt;
    const first = this.#bound?.introduced;
    if (first) this.#setOut(this.#bound!);
    else if (this.#bound) this.#introduce(this.#bound);
    else if (!this.session && !this.#leaving && this.#isPrinted()) {
      const where = this.#whereNow();
      // The boards take as long as all the rest, so they have a frame of their own.
      if (!this.#boards) this.#boards = this.#bindBoards();
      else if (where) this.#begin(where);
    }
    const { session } = this;
    this.#passage?.look();
    this.#carry?.step(dt);
    this.#follow();
    if (!session) return true;
    const presentable = session.step(dt);
    this.#carry?.follow(session.book.getWorldPosition(axis));
    this.#equipment!.layouts.urgent = this.#isWaiting(session);
    if (this.#passage) this.#stepAtDesk(this.#passage);
    else this.#stepInAir(session);
    return presentable && !first;
  }

  /** The book is in the hand, and there is nothing to be done with it until its text has been set. */
  #isWaiting({ summary, legible, sealed, travelling }: ReadingSession): boolean {
    return !summary && !legible && !sealed && !travelling && !this.#leaving;
  }

  /** Whether an open book is here to be read, and not merely on its way. */
  get legible(): boolean {
    return this.session?.legible === true;
  }

  /** Whether there is nothing new to draw. */
  get still(): boolean {
    return this.session?.still === true;
  }

  /** Whether there is only the air of the room to look at besides an open book. */
  get idleAtDesk(): boolean {
    return this.#passage?.needsShelf === false && !this.#leaving && this.session!.idle;
  }

  /** Draws the book and whatever is behind it. */
  draw(dt: number): void {
    const { stage } = this.#options;
    const { session } = this;
    if (session && this.#passage) this.#passage.draw(dt, session, this.#place);
    else if (session && this.#carry) this.#carry.draw(dt, session.book.needsRender);
    else if (this.needsShelf) stage.render(dt, session !== undefined);
    else stage.relax();
    session?.render();
    if (session) stage.invalidate();
  }

  /**
   * Shuts the book and returns it to its place.
   *
   * @param ready resolves when there is nothing more to be done with its pages
   */
  leave(ready?: Promise<void>): void {
    if (this.#leaving) return;
    this.#leaving = true;
    const { session } = this;
    if (!session) {
      this.#dropCover();
      this.#layout?.close();
      this.#giveBack();
      this.#finish();
      return;
    }
    if (ready) void ready.then(() => this.session === session && this.#carryBack(session));
    else this.#carryBack(session);
  }

  /** Call after the stage has changed its size. */
  resize(): void {
    this.#carry?.resize();
    this.session?.resize();
  }

  #carryBack(session: ReadingSession): void {
    const passage = this.#passage;
    passage?.goBack();
    this.#carry?.rise();
    const how = { hand: passage !== undefined, ...(this.#carry && this.#planReturn(this.#carry)) };
    void session.leaveTo(this.#there, how).then((there) => {
      if (!there || passage) return;
      this.#giveBack(this.#carry && copyPose(this.#there, newPose()));
      this.#options.stage.furniture.scene.show(this.book.id, true);
      this.#end();
    });
  }

  /** The place may be there only once the book is shut, when the way back begins. */
  #planReturn(carry: Carry): JourneyOptions {
    return {
      voyage: (away, stage, direction) => {
        const voyage = carry.voyage(away, stage, direction);
        this.#landing = this.#released && this.#taken.place?.() != null;
        this.#follow();
        return voyage;
      },
    };
  }

  /** Leaves everything as it is. */
  dispose(): void {
    this.#leaving = true;
    if (this.session) this.#end();
    else {
      this.#dropCover();
      this.#layout?.close();
    }
  }

  #print(): void {
    if (!this.#cover || !this.#equipment) return;
    const { renderer } = this.#options.stage;
    this.#printing = this.#equipment.bench.prepareJacket(renderer, this.#cover);
  }

  /** Goes on with sending the cover to the graphics card. True once that is done. */
  #isPrinted(): boolean {
    if (!this.#cover || !this.#equipment) return false;
    const until = performance.now() + UPLOAD;
    while (this.#printing) {
      if (this.#printing.next().done) this.#printing = undefined;
      else if (performance.now() > until) return false;
    }
    return true;
  }

  #bindBoards(): BookBinding {
    const { bench } = this.#equipment!;
    return bench.bindBook(bench.bookDimensions(this.#options.text), this.#cover!);
  }

  #dropCover(): void {
    this.#bound?.session.dispose();
    this.#bound?.carry?.dispose();
    this.#bound = undefined;
    this.#boards?.dispose();
    this.#boards = undefined;
    this.#printing?.return();
    if (this.#cover) this.#equipment?.bench.discardJacket(this.#cover);
  }

  /** Where to begin reading, if now is the time. */
  #whereNow(): 'desk' | 'air' | undefined {
    const { rehearsed } = this.#options;
    const desk = this.#room;
    if (!rehearsed() || this.#isDeskComing) return undefined;
    if (this.#table) return this.#isClear() ? 'desk' : undefined;
    if (!desk?.study) return this.#isClear() ? 'air' : undefined;
    return this.#time >= TURN_AT ? 'desk' : undefined;
  }

  get #room(): DeskRoom | undefined {
    const { desk, open } = this.#options;
    return open || !desk || 'lamp' in desk ? undefined : desk;
  }

  get #table(): WritingDesk | undefined {
    const { desk } = this.#options;
    return desk && 'lamp' in desk ? desk : undefined;
  }

  get #isDeskComing(): boolean {
    const desk = this.#room;
    return desk !== undefined && !desk.study && !desk.failed && this.#time < WAIT;
  }

  #stepInAir(session: ReadingSession): void {
    if (this.#carry) {
      // It goes on being held where the way began, for as long as that may be turned round.
      if (!this.#leaving && !this.#released && !session.travelling) {
        this.#released = true;
        this.#taken.release();
      }
      return;
    }
    const apart = session.distance > this.#equipment!.bench.DISSOLVE;
    const { scene } = this.#options.stage.furniture;
    if (!this.#leaving) {
      if (apart && !this.#released) {
        this.#released = true;
        this.#taken.release();
      }
    } else if ((session.remaining ?? Infinity) < HAND_OVER || !apart) {
      // On its way in before it is quite there, so that it need not stop in between.
      this.#giveBack();
      scene.show(this.book.id, !apart);
    }
  }

  #stepAtDesk(passage: Passage): void {
    if (!this.#leaving || !passage.atShelf) return;
    this.#giveBack();
    if (passage.returned) this.#end();
  }

  /** Binds the book. Presenting it to the renderer and drawing it have a frame each to themselves. */
  #begin(where: 'desk' | 'air'): void {
    const { bench, studio, layouts } = this.#equipment!;
    const { stage, coverFor, text, type, startAt, open, onLink } = this.#options;
    const study = where === 'desk' ? this.#room?.study : undefined;
    const table = this.#table;
    const carry = table && new bench.Carry(stage, table, this.#front, open);
    if (carry) carry.lettering = this.isLettering;
    const { pageWidth, pagesKept, glimpsesKept } = stage.quality;
    const session = new bench.ReadingSession({
      text,
      type,
      cover: this.#cover!,
      ...(this.#boards && { binding: this.#boards }),
      ...(coverFor && { coverFor }),
      layouts,
      studio,
      layout: this.#layout!,
      textures: {
        fineWidth: pageWidth,
        fineCapacity: pagesKept,
        draftCapacity: glimpsesKept,
      },
      stage: where,
      host: {
        renderer: stage.renderer,
        element: stage.canvas,
        ...(study
          ? { camera: study.camera, anchor: study.bookAnchor, views: study }
          : carry
            ? { camera: stage.camera, anchor: table.bookAnchor, views: carry.views }
            : {
                camera: stage.camera,
                standIn: true,
                lightAway: () => LIGHT[stage.furniture.scene.mood],
              }),
      },
      ...(startAt ? { startAt } : {}),
      ...(open ? { open } : {}),
      ...(onLink ? { onLink } : {}),
    });
    this.#boards = undefined;
    this.#bound = { session, study, carry, introduced: false };
  }

  #introduce(bound: Bound): void {
    const { session, study, carry } = bound;
    const { studio } = this.#equipment!;
    const scene = carry ? this.#options.stage.scene : study?.scene;
    studio.introduce(session.book, session.stage.camera, scene);
    bound.introduced = true;
  }

  #setOut({ session, study, carry }: Bound): void {
    const { stage, open, onSession } = this.#options;
    this.#bound = undefined;
    this.#carry = carry;
    this.session = session;
    if (carry) this.#table!.book = session;
    const passage =
      study &&
      new this.#equipment!.bench.Passage(
        stage,
        { study, crossing: this.#room!.crossing },
        this.book.id,
        this.#taken.size,
      );
    this.#passage = passage;
    onSession(session);
    if (passage) {
      session.addEventListener('motion', ({ motion }) => {
        if (motion.phase === 'move') passage.study.disturbAir(motion.position, motion.velocity);
      });
      this.#follow();
      void session.arriveFrom(this.#there, { open: true, hand: true, after: passage.untilDesk });
    } else if (!open) {
      this.#follow();
      if (carry) stage.furniture.scene.show(this.book.id, false);
      void session.arriveFrom(this.#there, { open: true, ...(carry && { voyage: carry.voyage }) });
    }
  }

  /** @param from where it has been brought, if not where the furniture has it */
  #giveBack(from?: ClosedBookPose): void {
    if (this.#returned) return;
    this.#returned = true;
    const { stage, hear } = this.#options;
    void stage.browser.putBack(from, { landed: this.#landing });
    if (this.#landing) hear('rest', 0);
    else {
      hear('slide', 0.5);
      hear('rest', 1.12);
    }
    this.#follow();
  }

  #end(): void {
    if (this.#equipment) this.#equipment.layouts.urgent = false;
    this.session?.dispose();
    if (this.#table) this.#table.book = undefined;
    this.#dropCover();
    this.session = undefined;
    this.#passage?.dispose();
    this.#passage = undefined;
    this.#carry?.dispose();
    this.#carry = undefined;
    this.#finish();
  }

  #follow(): void {
    const { position, quaternion } = this.#place;
    if (this.#returned) {
      const pose = this.#options.stage.furniture.scene.poseOf(this.book.id);
      if (pose) toReader(pose, this.#taken.size, this.#place);
    } else if (this.#leaving && this.#carry && this.#released) {
      this.#awaitReturn(this.#carry);
    } else {
      position.copy(this.#taken.position);
      quaternion.copy(this.#taken.quaternion);
    }
    copyPose(this.#place, this.#there);
    this.#passage?.toDesk(this.#there);
  }

  /** Finds where a notebook goes that comes from the desk: to its place, or before the eye. */
  #awaitReturn(carry: Carry): void {
    const { browser } = this.#options.stage;
    const { size } = this.#taken;
    const held = Object.assign(toReader(browser.presentation(size), size), { size });
    const place = this.#landing ? this.#taken.place?.() : undefined;
    const { position, quaternion } = place ?? held;
    this.#place.position.copy(position);
    this.#place.quaternion.copy(quaternion);
    carry.hand = place ? held : undefined;
  }

  /** Whether all of the book is clear of the furniture, where nothing can hide it. */
  #isClear(): boolean {
    if (this.#held || this.#lifted) return true;
    if (this.#taken.lifted) return false;
    const { position, quaternion, size } = this.#place;
    const { out, distance } = this.#front;
    turn.copy(quaternion);
    const reach = (x: number, y: number, z: number) =>
      axis.set(x, y, z).applyQuaternion(turn).dot(out);
    const thick = reach(0, size.thickness, 0);
    const nearest =
      position.dot(out) +
      Math.min(0, thick) -
      Math.abs(reach(size.width / 2, 0, 0)) -
      Math.abs(reach(0, 0, size.height / 2));
    return nearest > distance;
  }
}

const axis = new Vector3();
const turn = new Quaternion();
