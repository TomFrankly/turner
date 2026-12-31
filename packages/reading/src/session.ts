import {
  BookInteraction,
  BookObject,
  GRAB_FROM,
  type PagePlace,
  type BookBinding,
  type BookJump,
  type BookMotion,
  type BookPhase,
  type JacketArt,
  type NotebookArt,
  type PageContact,
  type PageMarks,
  PaperSheet,
  type PageTexturesOptions,
} from '@turner/book';
import type { Book, BookDimensions, LinkItem, TextAnchor, TocEntry } from '@turner/core';
import type { PageCarets } from '@turner/typeset/carets';
import { anchorOfPage, pageOfAnchor } from '@turner/typeset/places';
import {
  type BookExtent,
  type CameraPose,
  type PageSide,
  Spring,
  type StudyView,
} from '@turner/scene/rig';
import {
  EventDispatcher,
  MathUtils,
  Matrix4,
  Raycaster,
  Vector2,
  Vector3,
  type Vector3Like,
} from 'three';
import { AirStage } from './air/AirStage.ts';
import {
  bookDimensions,
  closedThickness,
  jacketSize,
  styleOf,
  type JacketSize,
} from './dimensions.ts';
import { Flight, type Voyage } from './flight.ts';
import { Folios, sectionAt, type LayoutSummary } from './layout/folios.ts';
import type { EditResult } from './layout/protocol.ts';
import { LayoutService, type Layout } from './layout/service.ts';
import { memory } from './memory.ts';
import { PageGestures } from './page-gestures.ts';
import { TextPointer, type TextPress } from './text-pointer.ts';
import {
  copyPose,
  HOME,
  newPose,
  placeClosed,
  poseOf,
  transformPose,
  turnPose,
  type ClosedBookPose,
} from './pose.ts';
import type { ReadingText } from './source.ts';
import type { ReadingStudio } from './studio.ts';
import { ownHand } from './own-hand.ts';
import { isStandard, readingStyle, type TypeChoices } from './type-choices.ts';
import { DeskStage, type ReadingHost, type ReadingStage } from './stage.ts';

/** Frames narrower than this, width over height, show one page at a time. */
const SINGLE_PAGE_BELOW = 0.8;
/** Addresses worth handing to a host, whatever a text may contain. */
const FOLLOWED = /^(https?|mailto):/i;
/** Room for error around a link, points. */
const NEAR = 2;
/** Changes of type closer together than this are taken as one, ms. */
const SECOND_THOUGHTS = 250;
/** A cover this near to shut no longer keeps the book from being carried off. */
const NEARLY_SHUT = 0.04;
/** A reader who has not turned a page for so long is taken to be reading this one, ms. */
const PAUSE = 500;
/** Empty leaves that a book to be written in has at its end, at least, and in how many at a time they are added. */
const SPARE_LEAVES = 10;
const QUIRE = 8;
/** More are bound in when no more than this many are left. */
const FEW_LEAVES = 3;
/** How long before it has quite arrived a book in the air may begin to open, s. */
const OVERLAP = 0.22;

export interface ReadingOptions {
  text: ReadingText;
  /** That of a notebook if the dimensions of the text's `binding` are those of one. */
  cover: JacketArt | NotebookArt;
  /** Boards already made in that cover, for the dimensions that `bookDimensions` gives. */
  binding?: BookBinding;
  /** How the reader likes the type; by default, as the book has it. */
  type?: TypeChoices;
  /** Artwork for boards of another size, as when larger type makes a thicker book. */
  coverFor?: (size: JacketSize) => Promise<JacketArt | NotebookArt>;
  host: ReadingHost;
  /** On a desk in the host's scene, or in the air before its camera. */
  stage: 'desk' | 'air';
  /** Shared between sessions that follow each other; by default each has its own. */
  layouts?: LayoutService;
  /**
   * The text, already being set: what `openText` returned for the same `layouts`, `text` and `type`. The
   * session closes it.
   */
  layout?: Layout;
  /** What earlier sessions on this renderer have used, so that this one need not begin with nothing. */
  studio?: ReadingStudio;
  /** Resolution and number of page pictures. */
  textures?: Partial<PageTexturesOptions>;
  /**
   * Opens a link in the text; only `http`, `https` and `mailto` addresses get here. Without it the links
   * are plain words. A sandboxed frame may not open windows, so this is for the host to do.
   */
  onLink?: (href: string) => void;
  /**
   * A page to open at, once the printed numbers are known, as from a link. Without one the closed book
   * keeps the reader's last place for when it is opened.
   */
  startAt?: (folios: Folios) => number | undefined;
  /**
   * The book has been open all along, for a reader who comes back to it: nothing moves to show it. Until it is
   * `legible` its pages are blank or still those of a guess.
   */
  open?: boolean;
}

export interface ReadingEvents {
  /** The text has been set: pages can be counted, found and named. Again after every change of style. */
  layout: { summary: LayoutSummary; folios: Folios };
  phase: { phase: BookPhase };
  /** Another page is being read; null when the book has been shut. */
  place: { page: number | null };
  /** The open book lies still, with other pages in view than when it last did. */
  rest: object;
  /** `motion` is reused between events; copy what you keep. */
  motion: { motion: BookMotion };
  /** A page has come down on a stack. `contact` is reused between events too. */
  contact: { contact: PageContact };
  /** Several spreads are turned in one gesture. `jump` is reused between events too. */
  jump: { jump: BookJump };
  /** The pointer has taken hold of the book, or let go. */
  hold: { active: boolean };
  /** A book put down on a desk has touched it, at this place in the world. */
  landed: { position: Vector3Like };
}

export interface JourneyOptions {
  /** Seconds that the book stays at the place away, which it follows, before it sets off. */
  after?: number;
  /** The place away is the reader's hand before the camera, and not a shelf to be drawn from. */
  hand?: boolean;
  /**
   * Plans the way between the two poses, for a host that moves the eye along with the book. Given one that is under way
   * in the other direction, it may turn that round.
   */
  voyage?: (away: ClosedBookPose, stage: ClosedBookPose, direction: 'arrive' | 'leave') => Voyage;
}

/** How long a camera should be on its way that goes with a book. The book is set down only after that. */
const secondsOf = (flight: Voyage) =>
  flight instanceof Flight ? flight.seconds : flight.remaining;

/** What takes the clicks on the pages of a text that can be written, and is told what becomes of them. */
export interface PageWriter {
  /** Whether there is a caret. Without one, links are followed as in any other book. */
  readonly active: boolean;
  /** Whether a click at this place is for the writer. Others turn the page. */
  takes(at: PagePlace): boolean;
  /** Whether there is something to click on at this place rather than text. */
  isBox(at: PagePlace): boolean;
  press(at: PagePlace, how: TextPress): void;
  /** The pointer that pressed is here now, or nearest to here. */
  drag(at: PagePlace): void;
  release(): void;
  /** The text has been set anew, in another type: it is to be handed to `setText` again. */
  reset(): void;
}

/** A pointer this far from the pages is beyond their edge, px. */
const BEYOND = 10;
/** Share of a page over which its slope in the window is measured. */
const STEP = 0.02;

interface Volume {
  book: BookObject;
  layout: Layout;
  pageCount: number;
}

interface Journey {
  flight: Voyage;
  /** The caller's own, in the host's world, which may move. */
  away: ClosedBookPose;
  finished(completed: boolean): void;
}

/**
 * One book being read: laid out, bound, on its stage and in the reader's hands. The host keeps the page,
 * the canvas and the clock: it calls `step`, draws its own scene, and then calls `render`.
 */
export class ReadingSession extends EventDispatcher<ReadingEvents> {
  readonly stage: ReadingStage;
  readonly text: ReadingText;

  readonly #options: ReadingOptions;
  readonly #layouts: LayoutService;
  readonly #ownsLayouts: boolean;
  readonly #gestures: PageGestures;
  readonly #stillness = matchMedia('(prefers-reduced-motion: reduce)');
  #volume: Volume;
  #cover: JacketArt | NotebookArt;
  #interaction: BookInteraction;
  readonly #text: TextPointer;
  #type: TypeChoices;
  #summary: LayoutSummary | undefined;
  /** The first pages can be read, of a book that is still being set. */
  #hasOpening = false;
  #folios = new Folios([]);
  #phase: BookPhase = 'closed';
  /** The view chosen by hand; otherwise it follows from the shape of the frame. */
  #chosenView: 'reading' | 'close' | undefined;
  /** Page being read when only one fits. */
  #side: PageSide = 'right';
  #lastSpread = 0;
  /** Where the reader is in the text, as of `page`. Kept through changes of type, lest they add up. */
  #anchor: { page: number; pageCount: number; words: TextAnchor } | undefined;
  /** Links on the open pages. */
  #links = new Map<number, LinkItem[]>();
  #journey: Journey | undefined;
  /** Closing before it is carried off. */
  #departure: (() => void) | undefined;
  /** What to do with a book that is still on its way, or has its back to the reader. */
  #onArrival: (() => void) | undefined;
  /** To be opened as soon as there is something to read. */
  #eager = false;
  #sealed: boolean;
  /** 1 with the closed book turned over by `turnOver`. */
  readonly #turned = new Spring(0);
  /** Another setting of the text, bound and waiting for its pages to be drawn. */
  #proof: { volume: Volume; summary: LayoutSummary; page: number } | undefined;
  #restyling = 0;
  #lastRestyled = -Infinity;
  /** The text as it has been written since the book was opened. */
  #written: Book | undefined;
  #writer: PageWriter | null = null;
  /** As of the last edit, by page. A layout tells of all pages with the first, and then only of those changed. */
  #carets: { of: Layout; pages: PageCarets[] } | undefined;
  #marks: readonly PageMarks[] = [];
  #rebinding = false;
  readonly #lift = new Spring(0);
  #rested: string | null = null;
  /** A page that a reader has asked for before it was bound in. */
  #beyond: number | undefined;
  /** The book as its text has turned out to be, to be put in place of the first in the next step. */
  #asked: number | undefined;
  /** The side that the reader has asked for by its number. */
  #aim: PageSide | undefined;
  #revised: { volume: Volume; page: number } | undefined;
  #disposed = false;
  /** Of the frame, width over height. */
  #aspect: number;
  readonly #matrix = new Matrix4();
  readonly #away = newPose();
  readonly #rest = newPose();
  readonly #pose = newPose();

  constructor(options: ReadingOptions) {
    super();
    this.#options = options;
    const { host, text } = options;
    this.#aspect = this.#measure();
    // A studio sees to it in its own time.
    if (!options.studio) PaperSheet.warmUp();
    this.text = text;
    this.#sealed = text.book === undefined;
    this.#type = options.type ?? {};
    this.#cover = options.cover;
    this.stage =
      options.stage === 'air'
        ? new AirStage(host, options.studio?.air, options.studio?.samples)
        : new DeskStage(host);
    this.#ownsLayouts = !options.layouts;
    this.#layouts = options.layouts ?? new LayoutService();
    // Before the gestures and the book, which it takes the pointer from.
    this.#text = new TextPointer(host.element, {
      textAt: (x, y) => {
        const at = this.#writablePlaceAt(x, y);
        return at && this.#isWritten(at) ? at : null;
      },
      linkAt: (x, y) => {
        const at = this.#writablePlaceAt(x, y);
        return at && this.#isLinkInText(at) ? at : null;
      },
      placeNear: (x, y) => this.#nearestPlace(x, y),
      press: (at, how) => this.#writer?.press(at, how),
      drag: (at) => this.#writer?.drag(at),
      dragOn: (direction) => {
        const { leftPage, rightPage } = this.book.state;
        const [first, last] = this.singlePage ? [this.page, this.page] : [leftPage, rightPage];
        const from = direction > 0 ? (last ?? first) : (first ?? last);
        const edge = direction > 0 ? 0 : 1;
        if (from !== null) this.#writer?.drag({ page: from + direction, x: edge, y: edge });
      },
      release: () => this.#writer?.release(),
      isStill: () => this.book.state.settled,
      take: () => {
        this.#gestures.cancel();
        this.#interaction.cancel();
        this.#interaction.enabled = false;
        if (this.stage.views) this.stage.views.controls.enabled = false;
      },
      onKey: () => this.#writer && this.#interaction.refresh(),
    });
    this.#gestures = new PageGestures(host.element, {
      claims: (x, y, touch) => {
        if (this.book.state.phase !== 'open') return false;
        if (this.singlePage) return this.#isOverBook(y) || this.isAtCorner(x, y);
        // The paper is not to be had near the spine, but pages that are written on are swiped wherever the text is.
        const at = touch && this.#writablePlaceAt(x, y);
        return at ? (at.page % 2 === 0 ? at.x : 1 - at.x) <= GRAB_FROM : false;
      },
      takesAll: () => this.singlePage,
      turnsLeaf: (direction) => this.singlePage && direction > 0 === (this.#side === 'right'),
      advance: (direction) => this.advance(direction),
      tap: (x, y) => {
        const link = this.#interaction.linkAt(x, y);
        if (link) this.#tap(link);
        return link !== null || !this.singlePage;
      },
    });

    const layout = this.#openFirstLayout();
    const dimensions = bookDimensions(text);
    const page = memory.recallPlace(text.id, dimensions.leafCount * 2) ?? 0;
    const open = this.#isOpenFromTheStart;
    [this.#volume, this.#interaction] = this.#put(
      this.#bind(layout, dimensions, page, open, options.binding),
      page,
    );
    if (open) this.stage.views?.setView(this.#view, { immediate: true, side: this.#side });
  }

  get book(): BookObject {
    return this.#volume.book;
  }

  /** Resolves once the text has been set; rejects if it cannot be. */
  get ready(): Promise<LayoutSummary> {
    return this.#volume.layout.ready;
  }

  get summary(): LayoutSummary | undefined {
    return this.#summary;
  }

  get folios(): Folios {
    return this.#folios;
  }

  get contents(): readonly TocEntry[] {
    return this.#summary?.toc ?? [];
  }

  /** The contents entry that the open page falls under. */
  get section(): TocEntry | undefined {
    return sectionAt(this.contents, this.page);
  }

  get pageCount(): number {
    return this.#volume.pageCount;
  }

  /** The page that a place in the book is remembered and cited by. */
  get page(): number {
    const { spread } = this.book.state;
    const page = this.singlePage && this.#side === 'left' ? 2 * spread - 1 : 2 * spread;
    return Math.max(0, Math.min(page, this.pageCount - 1));
  }

  /** Whether the frame has room for one page only. */
  get singlePage(): boolean {
    return this.#view === 'close' && this.#aspect < SINGLE_PAGE_BELOW;
  }

  /** The pointer has hold of a page, a cover or the text. */
  get active(): boolean {
    return this.#interaction.active || this.#text.active;
  }

  /** On its way to the stage or away from it. */
  get travelling(): boolean {
    return this.#journey !== undefined || this.#departure !== undefined;
  }

  /** Whether the host's picture can be seen. While it cannot, the host need not draw it. */
  get needsHost(): boolean {
    return this.stage.needsHost;
  }

  /** Whether the last picture is still right, so that neither it nor what is behind it need be drawn again. */
  get still(): boolean {
    return this.stage.still && !this.book.needsRender;
  }

  /** Whether the text has been set and the pages in view can be read. */
  get legible(): boolean {
    const isSet = this.#summary !== undefined || this.#hasOpening;
    return isSet && !this.#revised && this.book.legible;
  }

  /** Whether the book lies open and at rest, with its pages drawn and nobody's hand on it. */
  get idle(): boolean {
    const { state, sharp } = this.book;
    const { settled, phase } = state;
    return phase === 'open' && settled && sharp && !this.active && !this.travelling && !this.#proof;
  }

  /** Share of a flight that lies between the book and its place away: 0 there, 1 here. */
  get distance(): number {
    return this.#journey?.flight.distance ?? 1;
  }

  /** Seconds until the present flight is over; none if there is no flight, or a book has yet to be shut for it. */
  get remaining(): number | undefined {
    return this.#departure ? undefined : this.#journey?.flight.remaining;
  }

  /** There is nothing in the book to read, so it stays shut. */
  get sealed(): boolean {
    return this.#sealed;
  }

  get type(): TypeChoices {
    return this.#type;
  }

  /** For a text that turns out not to be there: the book can still be looked at. */
  seal(): void {
    this.#sealed = true;
    this.#eager = false;
  }

  /** Shows the other cover of a closed book. */
  turnOver(): void {
    if (this.travelling || this.#phase !== 'closed') return;
    this.#onArrival = undefined;
    this.#turned.goal = 1 - this.#turned.goal;
  }

  /** Whether a place in the window is on the closed book. */
  hits(clientX: number, clientY: number): boolean {
    const { book } = this;
    this.#aimAt(clientX, clientY);
    book.updateWorldMatrix(true, false);
    return raycaster.ray
      .applyMatrix4(this.#matrix.copy(book.matrixWorld).invert())
      .intersectsBox(book.closedBounds);
  }

  /** What is at a place in the window as far as the book goes; see `BookInteraction`. */
  distanceAt(clientX: number, clientY: number): number | null {
    return this.#interaction.distanceAt(clientX, clientY);
  }

  /** Whether a press at a place in the window is for the corner of a page; see `BookInteraction`. */
  isAtCorner(clientX: number, clientY: number): boolean {
    return this.#isInReach && this.#interaction.isAtCorner(clientX, clientY);
  }

  /** The pointer is on something in front of the book now. */
  pointerLeft(): void {
    this.#interaction.leave();
  }

  #aimAt(clientX: number, clientY: number): void {
    const { left, top, width, height } = this.#options.host.element.getBoundingClientRect();
    pointer.set(((clientX - left) / width) * 2 - 1, 1 - ((clientY - top) / height) * 2);
    raycaster.setFromCamera(pointer, this.stage.camera);
  }

  /** The place on the front cover of a shut notebook under a point in the window; see `CoilBinding`. */
  pointOnFront(clientX: number, clientY: number): { x: number; y: number } | null {
    const { binding } = this.book;
    if (this.#phase !== 'closed' || !('pointOnFront' in binding)) return null;
    this.#aimAt(clientX, clientY);
    return binding.pointOnFront(raycaster);
  }

  /** Where a place on the front cover of a notebook is in the host's world. */
  placeOnFront(point: { x: number; y: number }, out: Vector3): Vector3 | null {
    const { binding } = this.book;
    return 'placeOnFront' in binding ? binding.placeOnFront(point, out) : null;
  }

  /** Shows the cover again after the host has changed its artwork. Only for a notebook. */
  redress(): void {
    const { binding } = this.book;
    if (!('redress' in binding) || !('plastic' in this.#cover)) return;
    binding.redress(this.#cover);
    this.book.needsRender = true;
  }

  /** Opens the book once it is here and its first pages have been drawn. */
  openWhenReady(): void {
    this.#eager = !this.#sealed;
  }

  open(): void {
    this.#whenHere(() => this.book.open());
  }

  close(): void {
    this.#onArrival = undefined;
    this.#eager = false;
    this.#beyond = undefined;
    this.book.close();
  }

  goToPage(pageIndex: number): void {
    this.#whenHere(() => {
      const side = pageIndex % 2 === 1 ? 'left' : 'right';
      const { spread } = this.book.state;
      this.#aim = side;
      this.#beyond = this.#rebinding && pageIndex >= this.pageCount ? pageIndex : undefined;
      this.book.goToPage(pageIndex);
      this.#aim = undefined;
      if (this.book.state.spread !== spread) return;
      const { page } = this;
      this.#showSide(side);
      if (this.page !== page) this.#announcePlace();
    });
  }

  /** Onward or back: to the facing page if only one is in view, otherwise to the next leaf. */
  advance(direction: 1 | -1): void {
    this.#whenHere(() => {
      this.#beyond = undefined;
      const { phase, leftPage, rightPage } = this.book.state;
      const facing: PageSide = direction > 0 ? 'right' : 'left';
      const page = facing === 'right' ? rightPage : leftPage;
      if (this.singlePage && phase === 'open' && this.#side !== facing && page !== null) {
        this.#showSide(facing);
        this.#announcePlace();
      } else if (direction > 0) this.book.next();
      else this.book.previous();
    });
  }

  /** Gives the clicks on the text to a writer, or takes them back. */
  set writer(writer: PageWriter | null) {
    const { element } = this.#options.host;
    element.removeEventListener('mousedown', this.#keepFocus);
    if (writer) element.addEventListener('mousedown', this.#keepFocus);
    this.#writer = writer;
    if (writer) return;
    this.#text.cancel();
    this.setMarks([]);
  }

  /** A hand on the book, to turn a page or place the caret, takes the keyboard from nobody who is writing. */
  readonly #keepFocus = (event: Event): void => {
    if (this.#writer?.active) event.preventDefault();
  };

  /** The caret and the selected text. */
  setMarks(marks: readonly PageMarks[]): void {
    this.#marks = marks;
    this.book.setMarks(marks);
  }

  /** Whether the reader sees this page, lying still. */
  shows(page: number): boolean {
    const { phase, settled, leftPage, rightPage } = this.book.state;
    if (phase !== 'open' || !settled) return false;
    return this.singlePage ? page === this.page : page === leftPage || page === rightPage;
  }

  /**
   * Sets the text as it now is, in the present type, and has the pages that it changes drawn anew. One call at a
   * time. `writing` is the block with the caret in it.
   */
  async setText(book: Book, writing?: string): Promise<EditResult> {
    this.#written = book;
    const { layout } = this.#volume;
    await layout.ready;
    const result = await layout.edit(book, writing);
    if (this.#disposed || layout !== this.#volume.layout) return result;
    const { summary, changed } = result;
    const pages = this.#carets?.of === layout ? this.#carets.pages.slice(0, summary.pageCount) : [];
    for (const { page, carets } of changed) pages[page] = carets;
    this.#carets = { of: layout, pages };
    const former = this.#summary?.pageCount ?? 0;
    const books = [this.book];
    if (this.#proof?.volume.layout === layout) books.push(this.#proof.volume.book);
    for (const book of books) {
      for (const { page, band } of changed) if (band) book.redraw(page, band.from, band.to);
      for (let page = summary.pageCount; page < former; page++) book.redraw(page);
    }
    this.#summary = summary;
    this.#folios = new Folios(summary.folios);
    if (summary.pageCount !== former) this.#announceLayout();
    void this.#readLinks();
    void this.#thicken();
    return result;
  }

  /** Has everything made ready for the first call of `setText`, in idle time. */
  async prepareText(book: Book): Promise<void> {
    const { layout } = this.#volume;
    await layout.ready;
    if (!this.#disposed && layout === this.#volume.layout) await layout.prepareEdit(book);
  }

  /** Where a caret can stand on every page, once `setText` has been called for the present layout. */
  get carets(): readonly PageCarets[] {
    return this.#carets?.of === this.#volume.layout ? this.#carets.pages : [];
  }

  /**
   * How far the whole picture is shifted up, px, as when a keyboard covers the lower part of the window and the line
   * being written with it. It gets there gradually.
   */
  get lift(): number {
    return this.#lift.value;
  }

  set lift(pixels: number) {
    this.#lift.goal = pixels;
  }

  /** Where a place on an open page is in the window, px; null if the page is not there to see. */
  placeInWindow({ page, x, y }: PagePlace): { x: number; y: number } | null {
    if (!this.shows(page)) return null;
    this.stage.camera.updateMatrixWorld();
    this.book.updateWorldMatrix(true, true);
    const place = this.book.placeOnPage(page, x, y, new Vector3())?.project(this.stage.camera);
    if (!place) return null;
    const { left, top, width, height } = this.#options.host.element.getBoundingClientRect();
    return { x: left + ((place.x + 1) / 2) * width, y: top + ((1 - place.y) / 2) * height };
  }

  /** The place on the pages in view that is nearest to one in the window; null while they move. */
  placeNear(x: number, y: number): PagePlace | null {
    return this.#nearestPlace(x, y)?.place ?? null;
  }

  #nearestPlace(x: number, y: number): { place: PagePlace; beyond: 1 | -1 | 0 } | null {
    const hit = this.#interaction.placeAt(x, y);
    if (hit && this.shows(hit.page)) return { place: hit, beyond: 0 };
    const { leftPage, rightPage } = this.book.state;
    let nearest: { place: PagePlace; dx: number; dy: number } | undefined;
    for (const page of [leftPage, rightPage]) {
      const found = page === null ? null : this.#closest(page, x, y);
      if (
        found &&
        !(nearest && Math.hypot(nearest.dx, nearest.dy) < Math.hypot(found.dx, found.dy))
      )
        nearest = found;
    }
    if (!nearest) return null;
    const { place, dx, dy } = nearest;
    const { singlePage } = this;
    const [first, last] = [
      singlePage || place.page === leftPage || leftPage === null,
      singlePage || place.page === rightPage || rightPage === null,
    ];
    const beyond =
      last && (dx > BEYOND || dy > BEYOND) ? 1 : first && (dx < -BEYOND || dy < -BEYOND) ? -1 : 0;
    return { place, beyond };
  }

  /** The place of a page nearest to one in the window, and how far from it that is, px. */
  #closest(
    page: number,
    x: number,
    y: number,
  ): { place: PagePlace; dx: number; dy: number } | null {
    const place = { page, x: 0.5, y: 0.5 };
    let at = this.placeInWindow(place);
    // Newton's method: a page in perspective is nearly flat, so few steps are enough.
    for (let i = 0; at && i < 4; i++) {
      const along = this.placeInWindow({ ...place, x: place.x + (place.x < 0.5 ? STEP : -STEP) });
      const down = this.placeInWindow({ ...place, y: place.y + (place.y < 0.5 ? STEP : -STEP) });
      if (!along || !down) return null;
      const [sx, sy] = [place.x < 0.5 ? STEP : -STEP, place.y < 0.5 ? STEP : -STEP];
      const [a, b] = [(along.x - at.x) / sx, (down.x - at.x) / sy];
      const [c, d] = [(along.y - at.y) / sx, (down.y - at.y) / sy];
      const area = a * d - b * c;
      if (Math.abs(area) < 1) return null;
      const [dx, dy] = [x - at.x, y - at.y];
      place.x = MathUtils.clamp(place.x + (d * dx - b * dy) / area, 0, 1);
      place.y = MathUtils.clamp(place.y + (a * dy - c * dx) / area, 0, 1);
      at = this.placeInWindow(place);
    }
    return at && { place, dx: x - at.x, dy: y - at.y };
  }

  /** Looks closer, or sits back again. */
  changeView(): void {
    if (this.#phase === 'open' || this.#phase === 'opening') {
      this.#chosenView = this.#view === 'reading' ? 'close' : 'reading';
    }
    // With the book shut there is nothing to read, and this puts the camera back where it began.
    this.#lookAtBook();
  }

  /** The words on the open pages. */
  async read(): Promise<{ page: number; text: string }[]> {
    const { leftPage, rightPage } = this.book.state;
    const pages = [leftPage, rightPage].filter((page) => page !== null);
    const texts = await this.#volume.layout.read(pages);
    return pages.map((page, i) => ({ page, text: texts[i]! }));
  }

  /**
   * Sets the text anew as the reader likes it. The present pages can be read and turned until the new ones are
   * drawn; then the same words are in view on the new page. Resolves when they are, or when a later call
   * has made this one pointless.
   */
  async setType(type: TypeChoices): Promise<void> {
    if (this.#sealed) return;
    const turn = ++this.#restyling;
    this.#dropProof();
    const stale = () => this.#disposed || turn !== this.#restyling;
    // Whoever tries one after the other is to see the last of them, and not wait for those in between.
    const now = performance.now();
    const isAnother = now - this.#lastRestyled < SECOND_THOUGHTS;
    this.#lastRestyled = now;
    if (isAnother) await new Promise((resolve) => setTimeout(resolve, SECOND_THOUGHTS));
    if (stale()) return;
    const layout = openText(this.#layouts, this.#presentText, type);
    try {
      // The first setting may itself still be in progress.
      const summary = await layout.ready;
      await this.ready;
      // The same paper, more or less of it.
      const dimensions = this.#dimensionsFor(summary.pageCount, type);
      const cover = await this.#options.coverFor?.(jacketSize(dimensions));
      if (stale()) return layout.close();
      this.#cover = cover ?? this.#cover;
      for (;;) {
        const page = this.page;
        const words = this.#words;
        const target =
          words && summary.starts
            ? pageOfAnchor(summary.starts, words)
            : Math.round((page / this.pageCount) * summary.pageCount);
        const { phase } = this.book.state;
        const open = phase === 'open' || phase === 'opening';
        const volume = this.#bind(layout, dimensions, target, open);
        // Drawn out of sight; the renderer uploads its pages as it does those of any book.
        volume.book.visible = false;
        this.stage.anchor.add(volume.book);
        this.#proof = { volume, summary, page: target };
        await this.#until(
          () => stale() || (volume.book.legible && this.#canSwap()) || this.#phase === 'closed',
        );
        if (stale()) return layout.close();
        const nowOpen = this.#phase === 'open';
        if (this.page === page && nowOpen === open) break;
        // The reader has moved on in the meantime.
        this.#proof = undefined;
        volume.book.dispose();
      }
      this.#type = type;
      const words = this.#words;
      this.#swap();
      if (words) this.#anchor = { page: this.page, pageCount: this.pageCount, words };
      this.#announcePlace();
      this.#writer?.reset();
    } catch (error) {
      layout.close();
      if (!stale()) throw error;
    }
  }

  /**
   * Brings the closed book from a place in the host's world to the stage. With `camera`, a desk's own
   * camera takes over from that pose on the way. Resolves on arrival; false if it was sent back.
   *
   * `pose` is read again in every step until the book is here, so it may be that of something moving: the
   * book then leaves it at the speed at which it was going.
   */
  arriveFrom(
    pose: ClosedBookPose,
    options: { camera?: CameraPose; open?: boolean } & JourneyOptions = {},
  ): Promise<boolean> {
    if (options.open) this.openWhenReady();
    const arrival = this.#travel(pose, 'arrive', options);
    this.stage.arrive(secondsOf(this.#journey!.flight), options.camera);
    this.step(0);
    return arrival;
  }

  /**
   * Shuts the book and carries it to a place in the host's world, where it stays until the session is
   * disposed of. With `camera`, a desk's camera goes to that pose meanwhile. As in `arriveFrom`, the place
   * may move.
   */
  async leaveTo(
    pose: ClosedBookPose,
    options: { camera?: CameraPose } & Omit<JourneyOptions, 'after'> = {},
  ): Promise<boolean> {
    this.#onArrival = undefined;
    this.#eager = false;
    this.#restyling++;
    this.#dropProof();
    if (this.#phase !== 'closed') {
      this.close();
      const shut = await new Promise<boolean>((resolve) => {
        this.#departure = () => resolve(true);
      });
      if (!shut || this.#disposed) return false;
    }
    const departure = this.#travel(pose, 'leave', options);
    this.stage.leave(secondsOf(this.#journey!.flight), options.camera);
    return departure;
  }

  /** Where the closed book is now, in the host's world. */
  pose(out: ClosedBookPose = newPose()): ClosedBookPose {
    this.stage.fromWorld(this.#matrix).invert();
    return transformPose(poseOf(this.book, this.#faceDown, out), this.#matrix);
  }

  /** Call after the element has changed size, and any `views` of the host's have been told. */
  resize(): void {
    this.#aspect = this.#measure();
    this.stage.resize();
    if (this.#lift.value !== 0) this.#applyLift();
    const { views } = this.stage;
    // Another shape may call for another view; the same view keeps the reader's own zoom.
    if (views && views.view !== 'desk' && views.view !== this.#view) this.#lookAtBook();
  }

  /**
   * Advances the book by `dt` seconds. False if there is nothing fit to show yet, and the last picture
   * should stay up.
   */
  step(dt: number): boolean {
    this.#putRevised();
    let presentable = true;
    const still = this.#stillness.matches;
    if (still && !this.#interaction.active) presentable = this.#settle();
    else this.book.update(dt);
    this.#proof?.volume.book.update(dt);

    if (this.#departure && this.book.openness < NEARLY_SHUT) {
      const depart = this.#departure;
      this.#departure = undefined;
      depart();
    }
    const { flight } = this.#journey ?? {};
    const landed = flight?.step(dt) ?? false;
    if (still) flight?.finish();
    this.#stepStage(dt);
    this.#stepLift(dt);
    if (this.#journey) this.#placeInFlight(this.#journey);
    else this.#stepTurn(dt, still);
    if (landed) {
      this.dispatchEvent({
        type: 'landed',
        position: this.stage.anchor.getWorldPosition(new Vector3()),
      });
    }

    if (this.#eager && this.#canOpen && this.legible) {
      this.#eager = false;
      if (this.#phase === 'closed') this.book.open();
    }
    this.#interaction.enabled = this.#isInReach && !this.#text.active;
    if (this.stage.views) this.stage.views.controls.enabled = !this.active;
    this.#checkWaiting();
    this.#watchRest();
    return presentable;
  }

  /** Draws over the host's picture, when the stage is one that does. */
  render(): void {
    this.stage.render();
    this.book.needsRender = false;
  }

  dispose(): void {
    this.#disposed = true;
    if (this.#lift.value !== 0) this.stage.camera.clearViewOffset();
    this.#journey?.finished(false);
    this.#journey = undefined;
    this.#checkWaiting();
    this.#text.dispose();
    this.#gestures.dispose();
    this.#interaction.dispose();
    this.#dropProof();
    this.#revised?.volume.book.dispose();
    this.#volume.book.dispose();
    this.#volume.layout.close();
    if (this.#ownsLayouts) this.#layouts.dispose();
    this.stage.dispose();
  }

  /** Asking the page for this can cost it a new layout, so it is asked only when the size changes. */
  #measure(): number {
    const { clientWidth, clientHeight } = this.#options.host.element;
    return clientWidth / Math.max(1, clientHeight);
  }

  get #view(): 'reading' | 'close' {
    return this.#chosenView ?? (this.#aspect < SINGLE_PAGE_BELOW ? 'close' : 'reading');
  }

  get #isOpenFromTheStart(): boolean {
    return this.#options.open === true && !this.#sealed;
  }

  /** Shut over its last page, a book lies on its front cover. */
  get #faceDown(): boolean {
    return this.book.state.cover === 'back';
  }

  #openFirstLayout(): Layout {
    if (this.#sealed) return NO_TEXT;
    const layout = this.#options.layout ?? openText(this.#layouts, this.text, this.#type);
    layout.ready.then(
      (summary) => this.#disposed || this.#onLayout(summary),
      () => {}, // Whoever awaits `ready` hears of it.
    );
    // Nobody can be taken to a later page before the book has been set as far as that.
    const isNew = !this.#options.startAt && memory.recallPlace(this.text.id, 2) === undefined;
    if (isNew) void layout.opening.then((first) => (this.#hasOpening = first !== null));
    return layout;
  }

  /** The text has been set: pages can be drawn, counted and found. */
  #onLayout(summary: LayoutSummary): void {
    this.#summary = summary;
    this.#folios = new Folios(summary.folios);
    if (this.#hasOpening && this.#phase !== 'closed') {
      this.#present(undefined);
      void this.#complete();
      return;
    }
    const { layout } = this.#volume;
    // Binding a book takes a while, and so does drawing it for the first time.
    const revise = (dimensions: BookDimensions, page: number) =>
      (this.#revised = {
        volume: this.#bind(layout, dimensions, page, wasOpen && this.#isOpenFromTheStart),
        page,
      });
    const asked = this.#options.startAt?.(this.#folios);
    const recalled = memory.recallPlace(this.text.id, summary.pageCount, summary.starts);
    const wasOpen = this.book.state.phase !== 'closed';
    const dimensions = this.#dimensionsFor(summary.pageCount, this.#type);
    const page = asked ?? recalled;
    // The closed book looks the same from outside wherever its marker lies.
    if (this.pageCount !== dimensions.leafCount * 2 && this.pageCount !== summary.pageCount)
      revise(dimensions, page ?? 0);
    else if (
      (!wasOpen || this.#isOpenFromTheStart) &&
      page !== undefined &&
      page >> 1 !== this.page >> 1
    )
      revise(dimensions, page);
    if (!this.#revised) this.#present(asked);
    else this.#asked = asked;
  }

  /** The book that so many pages make, with some to spare if it is to be written in. */
  #dimensionsFor(pageCount: number, type: TypeChoices): BookDimensions {
    const pages = this.text.writable
      ? 2 * QUIRE * Math.ceil((pageCount / 2 + SPARE_LEAVES) / QUIRE)
      : pageCount;
    return bookDimensions(this.text, pages, isStandard(type));
  }

  get #presentText(): ReadingText {
    if (!this.#written) return this.text;
    const { layout: _, ...text } = this.text;
    return { ...text, book: this.#written };
  }

  /** Binds more leaves in when the text has come near the end. */
  async #thicken(): Promise<void> {
    const needed = this.#summary!.pageCount;
    if (this.#rebinding || this.#proof || needed <= this.pageCount - 2 * FEW_LEAVES) return;
    await this.#rebind();
  }

  /** Gives a book that has been opened before it was set the leaves that it turns out to have, and all its pages. */
  async #complete(): Promise<void> {
    await this.#rebind();
    if (this.#disposed || this.#phase !== 'closed' || this.#proof || this.travelling) return;
    // Shut in the meantime, it can be exchanged at once.
    const { page } = this;
    const dimensions = this.#dimensionsFor(this.#summary!.pageCount, this.#type);
    this.#revised = { volume: this.#bind(this.#volume.layout, dimensions, page), page };
  }

  /** Puts the open book into boards for as many pages as there are, unseen: the pages in view stay as they are. */
  async #rebind(): Promise<void> {
    this.#rebinding = true;
    const turn = this.#restyling;
    const stale = () => this.#disposed || turn !== this.#restyling;
    try {
      const needed = this.#summary!.pageCount;
      const dimensions = this.#dimensionsFor(needed, this.#type);
      this.#cover = (await this.#options.coverFor?.(jacketSize(dimensions))) ?? this.#cover;
      while (!stale()) {
        // Whoever leafs on would only have the work done again, and the page in view comes before it.
        let since = performance.now();
        const paused = () => {
          const now = performance.now();
          const isRead = this.#canSwap() && this.book.sharp && this.book.legible;
          if (!isRead) since = now;
          return isRead && (now - since > PAUSE || this.#beyond !== undefined);
        };
        await this.#until(() => stale() || this.#phase === 'closed' || paused());
        if (stale() || this.#phase === 'closed') return;
        const { page } = this;
        const volume = this.#bind(this.#volume.layout, dimensions, page, true);
        volume.book.visible = false;
        // The pages around these are there already, in the other book, and both take memory.
        volume.book.frugal = true;
        this.stage.anchor.add(volume.book);
        this.#proof = { volume, summary: this.#summary!, page };
        const moved = () => this.page >> 1 !== page >> 1 || this.#phase !== 'open';
        await this.#until(
          () => stale() || moved() || (volume.book.sharp && volume.book.legible && this.#canSwap()),
        );
        if (stale()) return;
        if (!moved()) {
          this.#proof = undefined;
          // On a page by itself, the side in view stays the same too.
          // Unless the reader has turned back from the last page that there was.
          const beyond = this.page >= this.pageCount - 2 ? this.#beyond : undefined;
          this.#beyond = undefined;
          this.#replace(volume, this.page);
          volume.book.frugal = false;
          this.#lookAtBook();
          if (beyond !== undefined) this.goToPage(beyond);
          return;
        }
        this.#dropProof();
      }
    } finally {
      this.#rebinding = false;
    }
  }

  #putRevised(): void {
    if (!this.#revised) return;
    const { volume, page } = this.#revised;
    this.#revised = undefined;
    const wasOpen = this.#phase !== 'closed';
    this.#replace(volume, page);
    if (this.#isOpenFromTheStart && this.#phase === 'open')
      this.stage.views?.setView(this.#view, { immediate: true, side: this.#side });
    else if (wasOpen) this.open();
    this.#present(this.#asked);
  }

  #present(asked: number | undefined): void {
    if (asked !== undefined) this.goToPage(asked);
    this.#announceLayout();
    this.#announcePlace();
  }

  #announceLayout(): void {
    const { folios } = this;
    this.dispatchEvent({ type: 'layout', summary: this.#summary!, folios });
  }

  #bind(
    layout: Layout,
    dimensions: BookDimensions,
    initialPage: number,
    initiallyOpen = false,
    binding?: BookBinding,
  ): Volume {
    const pageCount = dimensions.leafCount * 2;
    const { textures } = this.#options;
    const book = new BookObject({
      dimensions,
      rasterizer: layout.rasterizer(pageCount, dimensions.pageHeight / dimensions.pageWidth),
      cover: this.#cover,
      binding,
      initialPage,
      initiallyOpen,
      cradle: this.stage.cradle,
      renderer: this.#options.host.renderer,
      ...(textures ? { textures } : {}),
    });
    return { book, layout, pageCount };
  }

  /** Puts a book on the stage and in reach of the pointer. */
  #put(volume: Volume, page: number): [Volume, BookInteraction] {
    const { book } = volume;
    this.#phase = book.state.phase;
    this.#lastSpread = book.state.spread;
    this.#side = page % 2 === 1 ? 'left' : 'right';
    book.addEventListener('statechange', () => this.#onState());
    book.addEventListener('spreadchange', () => {
      const { spread } = book.state;
      this.#showSide(this.#aim ?? (spread > this.#lastSpread ? 'left' : 'right'));
      this.#lastSpread = spread;
      this.#announcePlace();
    });
    book.addEventListener('motion', ({ motion }) => this.dispatchEvent({ type: 'motion', motion }));
    book.addEventListener('jump', ({ jump }) => this.dispatchEvent({ type: 'jump', jump }));
    book.addEventListener('contact', ({ contact }) =>
      this.dispatchEvent({ type: 'contact', contact }),
    );
    if (this.#marks.length > 0) book.setMarks(this.#marks);
    this.stage.anchor.add(book);
    book.visible = true;
    this.stage.views?.setBookExtent(extentOf(book.dimensions));
    const { element } = this.#options.host;
    const interaction = new BookInteraction(book, this.stage.camera, element, {
      onActiveChange: (active) => this.dispatchEvent({ type: 'hold', active }),
      links: {
        has: (at) => this.#isWritten(at) || this.#linkAt(at) !== undefined,
        follow: (at) => this.#tap(at),
        cursor: (at) => (this.#isWritten(at) && !this.#writer!.isBox(at) ? 'text' : 'pointer'),
        holds: (at) => this.#isLinkInText(at),
      },
    });
    return [volume, interaction];
  }

  /** The place on a page at one in the window while the pages can be written on. */
  #writablePlaceAt(x: number, y: number): PagePlace | null {
    if (!this.#writer || !this.#isInReach || !this.book.state.settled) return null;
    return this.#interaction.placeAt(x, y);
  }

  /** Whether the pointer is for the text here, rather than for the page or a link. */
  #isWritten(at: PagePlace): boolean {
    if (this.#text.turning || !this.#writer?.takes(at)) return false;
    return this.#writer.active || this.#linkAt(at) === undefined;
  }

  /** Whether a click here follows a link in a text that can be written. */
  #isLinkInText(at: PagePlace): boolean {
    if (this.#text.turning || !this.#writer || this.#writer.active) return false;
    return this.#writer.takes(at) && this.#linkAt(at) !== undefined;
  }

  #tap(at: PagePlace): void {
    if (!this.#isWritten(at)) return this.#follow(at);
    this.#writer!.press(at, {
      extend: false,
      touch: true,
      held: false,
      time: performance.now(),
    });
    this.#writer!.release();
  }

  #replace(volume: Volume, page: number): void {
    this.#interaction.dispose();
    this.#volume.book.dispose();
    if (this.#volume.layout !== volume.layout) this.#volume.layout.close();
    [this.#volume, this.#interaction] = this.#put(volume, page);
    if (this.#journey) this.#placeInFlight(this.#journey);
    else if (this.#turned.value) this.#placeTurned();
  }

  /** A moment when one book can take another's place unnoticed: everything is still. */
  #canSwap(): boolean {
    const { phase, settled } = this.book.state;
    return phase === 'open' && settled && !this.active && !this.travelling;
  }

  #swap(): void {
    const { volume, summary, page } = this.#proof!;
    this.#proof = undefined;
    this.#replace(volume, page);
    this.#summary = summary;
    this.#folios = new Folios(summary.folios);
    this.#announceLayout();
    if (this.#phase === 'open') this.#lookAtBook();
    void this.#readLinks();
  }

  #dropProof(): void {
    this.#proof?.volume.book.dispose();
    this.#proof = undefined;
    this.#checkWaiting();
  }

  #waiting: { condition: () => boolean; resolve: () => void } | undefined;

  /** Resolves in the first `step` after which `condition` holds. */
  #until(condition: () => boolean): Promise<void> {
    return new Promise((resolve) => (this.#waiting = { condition, resolve }));
  }

  #checkWaiting(): void {
    if (!this.#waiting?.condition()) return;
    const { resolve } = this.#waiting;
    this.#waiting = undefined;
    resolve();
  }

  /** Before a reader's eyes a cover can begin to rise while the last of the way is still being covered. */
  get #canOpen(): boolean {
    const flight = this.#journey?.flight;
    const nearly = flight && !flight.leaving && !this.stage.solid && flight.remaining < OVERLAP;
    return this.#isHere || nearly === true;
  }

  /** On the stage with its front to the reader. */
  get #isHere(): boolean {
    return !this.travelling && this.#turned.value === 0 && this.#turned.goal === 0;
  }

  /** Whether the pointer may take hold of the book. */
  get #isInReach(): boolean {
    return this.#isHere && !this.#eager && !this.#sealed;
  }

  #whenHere(act: () => void): void {
    if (this.#sealed) return;
    if (this.#isHere) act();
    else {
      this.#onArrival = act;
      this.#turned.goal = 0;
    }
  }

  #arrived(): void {
    const act = this.#onArrival;
    this.#onArrival = undefined;
    act?.();
  }

  #stepTurn(dt: number, still: boolean): void {
    const turned = this.#turned;
    if (turned.value === turned.goal) return;
    turned.step(dt, 6);
    if (
      still ||
      (Math.abs(turned.value - turned.goal) < 0.0005 && Math.abs(turned.velocity) < 0.01)
    )
      turned.snap();
    this.#placeTurned();
    if (this.#isHere) this.#arrived();
  }

  #placeTurned(): void {
    const angle = this.#turned.value * Math.PI;
    if (angle === 0) this.#settleHome();
    else {
      const pose = turnPose(copyPose(this.#restPose(), this.#pose), angle);
      placeClosed(this.book, pose, this.#faceDown);
    }
    this.book.needsRender = true;
  }

  /** Not merely close to where it belongs: from here on it is an ordinary book. */
  #settleHome(): void {
    this.book.position.set(0, 0, 0);
    this.book.quaternion.identity();
    this.book.scale.set(1, 1, 1);
  }

  #showSide(side: PageSide): void {
    const { leftPage, rightPage } = this.book.state;
    this.#side = leftPage === null ? 'right' : rightPage === null ? 'left' : side;
    this.#lookAtBook();
  }

  #lookAtBook(): void {
    const reading = this.#phase === 'opening' || this.#phase === 'open';
    const view: StudyView = reading ? this.#view : 'desk';
    this.stage.views?.setView(view, { side: this.#side });
  }

  /** Whether a height in the window, px, falls on the open pages. */
  #isOverBook(y: number): boolean {
    const { pageHeight, leafCount, leafThickness } = this.book.dimensions;
    const { top, height } = this.#options.host.element.getBoundingClientRect();
    const [head, foot] = [-1, 1].map((end) => {
      const edge = new Vector3(0, (leafCount * leafThickness) / 2, (end * pageHeight) / 2);
      this.stage.anchor.localToWorld(edge).project(this.stage.camera);
      return top + ((1 - edge.y) / 2) * height;
    });
    return y > head! && y < foot!;
  }

  /**
   * For readers who ask for less motion: works through the animation unseen. False if it needs longer
   * than a frame's worth of patience, in which case the last picture simply stays up.
   */
  #settle(): boolean {
    this.book.skip();
    const deadline = performance.now() + 80;
    do {
      this.book.update(1 / 60);
      const { phase, settled } = this.book.state;
      if (settled && (phase === 'open' || phase === 'closed')) return true;
    } while (performance.now() < deadline);
    return false;
  }

  #onState(): void {
    const { phase } = this.book.state;
    if (phase === this.#phase) return;
    this.#phase = phase;
    this.#lookAtBook();
    this.dispatchEvent({ type: 'phase', phase });
    if (phase === 'open') this.#announcePlace();
    if (phase === 'closed') this.dispatchEvent({ type: 'place', page: null });
  }

  /** The words at the top of the present page. */
  get #words(): TextAnchor | undefined {
    const { page, pageCount } = this;
    const kept = this.#anchor;
    if (kept?.page === page && kept.pageCount === pageCount) return kept.words;
    const starts = this.#summary?.starts;
    return starts && anchorOfPage(starts, page);
  }

  async #readLinks(): Promise<void> {
    if (!this.#options.onLink || !this.#summary) return;
    const { leftPage, rightPage, spread } = this.book.state;
    const pages = [leftPage, rightPage].filter((page) => page !== null);
    const { layout } = this.#volume;
    const links = await layout.links(pages).catch(() => []);
    if (layout !== this.#volume.layout || this.book.state.spread !== spread) return;
    this.#links = new Map(pages.map((page, i) => [page, links[i] ?? []]));
  }

  #linkAt({ page, x, y }: PagePlace): LinkItem | undefined {
    const { trim } = this.#summary ?? {};
    if (!trim) return undefined;
    const [atX, atY] = [x * trim.width, y * trim.height];
    return this.#links
      .get(page)
      ?.find(
        (link) =>
          FOLLOWED.test(link.href) &&
          atX >= link.x - NEAR &&
          atX <= link.x + link.width + NEAR &&
          atY >= link.y - NEAR &&
          atY <= link.y + link.height + NEAR,
      );
  }

  #follow(at: PagePlace): void {
    const link = this.#linkAt(at);
    if (link) this.#options.onLink?.(link.href);
  }

  #announcePlace(): void {
    const { phase } = this.book.state;
    if (!this.#summary || phase === 'closed' || phase === 'closing') return;
    const { page } = this;
    void this.#readLinks();
    const { pageCount } = this.#summary;
    memory.keepPlace(this.text.id, { pageIndex: page, pageCount, anchor: this.#words });
    this.dispatchEvent({ type: 'place', page });
  }

  #travel(
    pose: ClosedBookPose,
    direction: 'arrive' | 'leave',
    { after = 0, hand = false, voyage }: JourneyOptions,
  ): Promise<boolean> {
    const setOut = this.distance > 0;
    const presence = direction === 'leave' ? (this.#journey?.flight.presence ?? 1) : 1;
    this.#journey?.finished(false);
    const { stage } = this;
    transformPose(copyPose(pose, this.#away), stage.fromWorld(this.#matrix));
    // Sent back, perhaps before it had arrived or while it was turned over: from wherever it has got to.
    if (direction === 'leave') poseOf(this.book, this.#faceDown, this.#rest);
    else this.#restPose();
    this.#turned.snap(0);
    const eye = stage.anchor.worldToLocal(stage.camera.getWorldPosition(new Vector3()));
    const rest = copyPose(this.#rest, newPose());
    const flight =
      voyage?.(this.#away, rest, direction) ??
      new Flight(this.#away, rest, {
        direction,
        lands: stage.solid,
        ...(!hand && { eye }),
        after,
        presence,
      });
    // Called back before it had gone anywhere, it is there already.
    if (direction === 'leave' && !setOut) flight.finish();
    return new Promise((finished) => {
      this.#journey = { flight, away: pose, finished };
    });
  }

  /** Where the closed book lies when it is here. */
  #restPose(): ClosedBookPose {
    const { closedBounds } = this.book;
    return poseOf({ closedBounds, ...HOME }, this.#faceDown, this.#rest);
  }

  #placeInFlight(journey: Journey): void {
    const { flight, away } = journey;
    const { book } = this;
    transformPose(copyPose(away, flight.away), this.stage.fromWorld(this.#matrix));
    if (flight.done && flight.distance === 1) {
      this.#settleHome();
      this.#endJourney(journey);
    } else {
      placeClosed(book, flight.sample(this.#pose), this.#faceDown);
      if (flight.done) journey.finished(true);
    }
    book.needsRender = true;
  }

  #endJourney(journey: Journey): void {
    this.#journey = undefined;
    journey.finished(true);
    this.#arrived();
  }

  #stepLift(dt: number): void {
    const lift = this.#lift;
    if (lift.value === lift.goal) return;
    lift.step(dt, 14);
    if (this.#stillness.matches || Math.abs(lift.value - lift.goal) < 0.25) lift.snap();
    this.#applyLift();
  }

  #applyLift(): void {
    const { clientWidth, clientHeight } = this.#options.host.element;
    const { camera } = this.stage;
    const { value } = this.#lift;
    if (value === 0) camera.clearViewOffset();
    else camera.setViewOffset(clientWidth, clientHeight, 0, value, clientWidth, clientHeight);
    this.book.needsRender = true;
  }

  /** Tells when the open book has come to rest with other pages, or another page, in view. */
  #watchRest(): void {
    const { phase, settled, spread } = this.book.state;
    const rest = phase === 'open' && settled ? `${spread} ${this.#side}` : null;
    if (rest === this.#rested) return;
    this.#rested = rest;
    if (rest) this.dispatchEvent({ type: 'rest' });
  }

  #stepStage(dt: number): void {
    const { book } = this;
    const flight = this.#journey?.flight;
    this.stage.step(dt, {
      presence: flight?.presence ?? 1,
      distance: flight?.distance ?? 1,
      openness: book.openness,
      height: flight ? Math.max(0, book.position.y) : 0,
      extent: extentOf(book.dimensions),
    });
  }
}

/** Has all that it takes to set a text loaded before the first is chosen. `text` is any of them. */
export async function prepareType(
  layouts: LayoutService,
  text: ReadingText,
  type: TypeChoices = {},
): Promise<void> {
  await layouts.warmUp(looksOf(text, type));
}

function looksOf(text: ReadingText, type: TypeChoices) {
  const font = type.typeface === 'personal' ? ownHand.current : undefined;
  return { style: styleOf(text, isStandard(type) ? undefined : readingStyle(type, font)), font };
}

/** Begins setting a text, before there is a session or even a renderer to show it. */
export function openText(
  layouts: LayoutService,
  text: ReadingText,
  type: TypeChoices = {},
): Layout {
  const { id, book, loadImage } = text;
  if (book === undefined) return NO_TEXT;
  // A finished layout is of the book as designed.
  const layout = isStandard(type) ? text.layout : undefined;
  const words = typeof book === 'function' ? book() : book;
  return layouts.open({ bookId: id, book: words, layout, ...looksOf(text, type) }, loadImage);
}

/** Of a book that nobody can open. */
const NO_TEXT: Layout = {
  ready: new Promise<never>(() => {}),
  opening: new Promise<never>(() => {}),
  rasterizer: (pageCount, aspect) => ({
    pageCount,
    aspect,
    rasterize: () => new Promise<never>(() => {}),
  }),
  edit: () => new Promise<never>(() => {}),
  prepareEdit: () => new Promise<never>(() => {}),
  read: async (pages) => pages.map(() => ''),
  links: async (pages) => pages.map(() => []),
  close: () => {},
};

const raycaster = new Raycaster();
const pointer = new Vector2();

function extentOf(dimensions: BookDimensions): BookExtent {
  return {
    pageWidth: dimensions.pageWidth,
    pageHeight: dimensions.pageHeight,
    thickness: closedThickness(dimensions),
  };
}
