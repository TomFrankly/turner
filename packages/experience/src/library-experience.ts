import type { FolderView } from '@turner/cabinet';
import type { Book, BookSaver, ShelfBook } from '@turner/core';
import type { NotebookDimensions } from '@turner/cover';
import {
  arrange,
  type ArrangeOptions,
  estimatePageCount,
  type Filer,
  type Filing,
  type FilingTag,
  UNFILED_DRAWER,
} from '@turner/library';
import {
  type LayoutService,
  type Letters,
  memory,
  type ReadingSession,
  type ReadingStudio,
  type ReadingText,
  ownHand,
  readTypeChoices,
  TURN_KEY,
  type TypeChoices,
  type TypeDefaults,
} from '@turner/reading';
import { nextSoundMode, readSoundMode, Sounds } from '@turner/reading/sound';
import type { Mood, Quality } from '@turner/scene';
import { type Preparation, Preparations } from '@turner/scene/warm-up';
import type { ArtworkSource } from '@turner/shelf';
import { EventDispatcher, Vector3 } from 'three';
import {
  changeShelf,
  findBooks,
  readShelfChoices,
  SHELF_OPTIONS,
  type ShelfChoices,
  type ShelfOption,
} from './arrangement.ts';
import { Bookshelf } from './bookshelf.ts';
import { Comeback } from './comeback.ts';
import { DeskRoom } from './desk-room.ts';
import type { DrawerLabel } from './drawer-label.ts';
import type { DrawerMenu } from './drawer-menu.ts';
import type { FilingCabinet } from './filing-cabinet.ts';
import type { Floor, Furniture, Taken } from './furniture.ts';
import { LibraryStage } from './library-stage.ts';
import type { NewNote } from './new-note.ts';
import { type Cabinetful, withBook, withNote, withTag } from './refile.ts';
import { chooseQuality } from './quality.ts';
import { Pace } from './pace.ts';
import type { ReadingInterface } from './reading-interface.ts';
import { BookNote } from './ui/book-note.ts';
import { element } from './ui/dom.ts';
import { Frontispiece } from './ui/frontispiece.ts';
import { Hints } from './ui/hints.ts';
import { type Surroundings, SURROUNDINGS } from './surroundings.ts';
import { ShelfInterface } from './ui/shelf-interface.ts';
import { TitleField } from './ui/title-field.ts';
import { type Equipment, type StartAt, Visit, type VisitOptions } from './visit.ts';
import { chooseWay, FOLDER_VIEWS, type Way, WAYS } from './way.ts';
import { CABINET_WORDING, SHELF_WORDING, type Wording } from './wording.ts';
import { Writing } from './writing.ts';

/** The type is usually set before the book has arrived. If not, the reader is told, ms. */
const PATIENCE = 2500;
/** Preparations for reading begin once the shelves have been in view for this long, ms. */
const LEISURE = 400;
/** The time that they may take in a frame while the shelves rest, and while a book is waiting for them, ms. */
const SPARE = { resting: 4, waiting: 8, unseen: 40 };
/** The same as a share of the last frame, for machines that draw slowly and would otherwise never finish. */
const SHARE = { resting: 0.2, waiting: 0.4, unseen: 0.6 };
/** How long a reader who comes back to a book waits for it at most before being shown how far it has got, ms. */
const RETURN = 10_000;
/** Pauses between attempts at a new graphics context, ms. A browser may refuse one for some time. */
const RETRIES = [0, 300, 1000, 3000, 6000];
/** A book that has been pointed at for so long may be taken next, and its text is fetched, ms. */
const DWELL = 120;
/** For how long a text fetched ahead is as good as a new one, ms: something may have been written elsewhere. */
const FRESH = 60_000;
/** Shelves that never rest do not hold them up longer than this, ms. */
const RESTLESS = 2500;
/** After this long without a sign of the reader the study is drawn less often, s: for its dust and its candle. */
const IDLE = 4;
/** Time between its pictures then, s. */
const NAP = 1 / 15;
/** Shadows on the desk, pixels each way for an area of about 1.2 m: at most 2.4 MB on a phone. */
const DESK_SHADOWS: Record<Quality, number> = { least: 512, low: 768, medium: 1536, high: 2048 };
/** Time for the light of a room to change, s. */
const DUSK = 3.5;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const projected = new Vector3();
/** Travel in pixels that turns a click into a drag. */
const DRAG = 6;

const newCanvas = (label: string) => element('canvas', { 'aria-label': label, role: 'img' });
/** In the order of need: for any book, for the first page turned, for the desk. */
const newPreparations = () => ({
  book: new Preparations(),
  pages: new Preparations(),
  desk: new Preparations(),
});

/** `shelf` is a bookcase of bound books; `cabinet` a filing cabinet of spiral notebooks. */
export type Furnishing = 'shelf' | 'cabinet';

export interface LibraryExperienceOptions {
  /** All that can be read, each once, even if it is filed in several drawers. */
  books: readonly ShelfBook[];
  /** Default `shelf`. */
  furnishing?: Furnishing;
  /** What is in which drawer and folder of the cabinet, by the books' ids. */
  filing?: Filing;
  /** Fetches the words of a book, or finds the URL of their JSON. Rejects with a message for the reader. */
  loadText(book: ShelfBook): Promise<Book | string>;
  /** Whether `loadText` can be expected to work. By default, whether the book has a `text`. */
  canRead?(book: ShelfBook): boolean;
  /** Fetches a picture in a book, where its `src` is not simply a URL. */
  loadImage?(book: ShelfBook, src: string): Promise<Blob | ImageBitmap>;
  /** Finished covers, for books that have them. The others are designed here. */
  artwork?: ArtworkSource;
  /**
   * Finds another address for a book's cover when the picture at `failed`, at first its `coverUrl`, could not be
   * fetched: signed addresses expire. Asked once for each attempt.
   */
  coverUrl?(bookId: string, failed: string): Promise<string | undefined>;
  /** The same for the picture that is a book's icon. */
  iconUrl?(bookId: string, failed: string): Promise<string | undefined>;
  /**
   * Where what a reader writes in a book goes. Writing is offered in the books that have one, if `loadText` gives the
   * book itself and there are blocks in it that may be changed; what was written before is for `loadText` to include.
   */
  saver?(book: ShelfBook): BookSaver | undefined;
  /**
   * What is written in one book can mention the others: their ids are those that `BookSaver` takes for a `mention` of a
   * page. Otherwise only dates can be mentioned.
   */
  mentionable?: boolean;
  /**
   * For a cabinet: puts new notes and drawers where the others come from. What it can do is offered to the reader. A note
   * just made is opened with `loadText` and `saver`, and shown here from then on, also before `setBooks` brings it.
   */
  filer?: Filer;
  /** Shows the page that a book has elsewhere: offered while it is in the hand. */
  openPage?(book: ShelfBook): void;
  /** What to call that. Default "Open its page". */
  pageLabel?: string;
  /** Follows a link in a text. By default it opens in another tab. */
  openLink?(href: string): void;
  /** `room`, the default, is a panelled library; `plain` a bookcase against a bare wall, with less to download. */
  setting?: Surroundings;
  /** Offers the reader the other setting too. Off by default. */
  chooseSetting?: boolean;
  /**
   * How a book is read. `full`: it is carried to a desk in a study. `light`: it opens in the air before the
   * shelves. `auto` decides by the device. With this option given the reader can choose the other way.
   * The desk is fetched only for the full way; where it cannot be had, books open before the shelves. Default
   * `light`, without a choice.
   *
   * For a cabinet there is always the choice, as its desk stands in the same room and costs little. Default and `auto`:
   * `full`.
   */
  way?: Way | 'auto';
  /** Not for a cabinet. How the shelves are until the reader chooses otherwise. */
  arrangement?: ArrangeOptions;
  /** Typeface, paper and space between lines until the reader chooses otherwise. Default: as the book was designed. */
  type?: TypeDefaults;
  mood?: Mood;
  quality?: Quality;
  /**
   * What the choices about these shelves are remembered under: their order, light and setting, and the way of reading.
   * By default all libraries at one origin share them. Places in books, type and sound go with the reader everywhere.
   */
  memoryPrefix?: string;
  /**
   * When the page has been loaded again with a book open, begins with that book at its page, without taking it from
   * the shelf; and with a simpler picture on a phone that has had to end the page more than once in a short time.
   * Kept under `memoryPrefix`. Off by default.
   */
  comeBack?: boolean;
  /** Whose keys are listened to while reading. By default those pressed inside `host`. */
  keys?: EventTarget;
  /** Written on the page seen while the shelves are being filled. */
  title?: string;
}

export interface LibraryEvents {
  /** A book has been taken from the shelf. */
  take: { book: ShelfBook };
  /** Another page is being read, or with null none, as the book is shut. */
  place: { book: ShelfBook; page: number | null; session: ReadingSession };
  /** A book has been put back, and none is in hand. */
  return: { book: ShelfBook };
}

/** A library that can be read in: shelves, and the book that has been taken from them, in one element. */
export class LibraryExperience extends EventDispatcher<LibraryEvents> {
  /** Resolves once the shelves are filled and drawn; rejects where they cannot be. */
  readonly ready: Promise<void>;

  readonly #host: HTMLElement;
  readonly #options: LibraryExperienceOptions;
  readonly #wording: Wording;
  #canvas: HTMLCanvasElement;
  /** Fetched when it is needed. */
  #cabinets: typeof import('./filing-cabinet.ts') | undefined;
  readonly #frontispiece: Frontispiece;
  readonly #hints = new Hints('turner:learned');
  readonly #note: BookNote;
  readonly #abort = new AbortController();
  readonly #sounds: Sounds;
  #preparations = newPreparations();
  readonly #pace = new Pace();
  #stage: LibraryStage | undefined;
  #desk: DeskRoom | undefined;
  #equipment: Equipment | undefined;
  #layouts: LayoutService | undefined;
  #equipping: Promise<Equipment> | undefined;
  /** The ways of reading for which the studio is ready, or for which there is no use in waiting. */
  #rehearsed = new Set<Way>();
  /** The last frame put a new picture on the canvas. */
  #drew = false;
  /** Since the reader last did anything, or the book, s. */
  #idle = 0;
  /** Time that has yet to pass in the picture, s. */
  #nap = 0;
  /** When there was last time for preparations. */
  #lastRest = 0;
  #way: Way;
  #setting: Surroundings;
  /** Ends with the present canvas. */
  #scene = new AbortController();
  /** The shelves are being built again in other surroundings. */
  #moving = false;
  readonly #comeback: Comeback | undefined;
  /** A book that was open before, until it turns up among `#books` or the reader does something else. */
  #awaited: string | undefined;
  /** Where the reader was before, until it is there again or the reader does something else. */
  #goal: unknown;
  /** Where the reader is in the furniture. */
  #place: unknown;
  /** To be called once the book that the reader comes back to can be read, or will not be. */
  #unveil: (() => void) | undefined;
  /** After this a book is shown as far as it has got, once there is one. */
  #patientUntil = 0;
  /** The shelves are not complete, and something else is shown in their place. */
  #unseen = false;
  /** The graphics context is gone, and nothing can be drawn. */
  #blind = false;
  #leisure: ReturnType<typeof setTimeout> | undefined;
  #shelves: ShelfInterface | undefined;
  #reading: ReadingInterface | undefined;
  #writing: Writing | undefined;
  /** For titles written on a cover or a card. Only for a cabinet. */
  #field: TitleField | undefined;
  #newNote: NewNote | undefined;
  #label: DrawerLabel | undefined;
  #drawerMenu: DrawerMenu | undefined;
  #folderView: FolderView;
  #visit: Visit | undefined;
  /** To be taken when the book in hand has gone back. */
  #next: { id: string; startAt?: StartAt } | undefined;
  #books: readonly ShelfBook[];
  #filing: Filing;
  /** Changes that wait until no book is in hand. */
  #overdue = false;
  /** What will be heard of the shelves, and when, s. */
  #cues: { kind: 'slide' | 'rest'; after: number }[] = [];
  #choices: ShelfChoices;
  #type: TypeChoices;
  #mood: Mood;
  #anchor: Vector3 | undefined;
  #dwell: ReturnType<typeof setTimeout> | undefined;
  /** The text of a book that has not been taken yet, but may be next. */
  #ahead: { book: ShelfBook; words: Promise<Book | string>; until: number } | undefined;
  #returnFocus: HTMLElement | null = null;
  #waiting: ReturnType<typeof setTimeout> | undefined;
  #frame = 0;
  #lastFrame = 0;

  /** @param host is filled, and must have a size of its own */
  constructor(host: HTMLElement, options: LibraryExperienceOptions) {
    super();
    this.#host = host;
    this.#options = options;
    this.#wording = this.#isCabinet ? CABINET_WORDING : SHELF_WORDING;
    this.#type = readTypeChoices(this.#letters, options.type);
    this.#canvas = newCanvas(this.#wording.picture);
    this.#books = options.books;
    this.#filing = options.filing ?? { drawers: [] };
    const { sort = 'author', group = 'none', display = 'spine' } = options.arrangement ?? {};
    this.#choices = readShelfChoices(this.#recall('shelves'), { sort, group, display });
    this.#mood = options.mood ?? (this.#recall('mood') === 'evening' ? 'evening' : 'afternoon');
    if (options.comeBack)
      this.#comeback = new Comeback({
        recall: () => this.#recall('visit'),
        keep: (value) => this.#keep('visit', value),
      });
    this.#awaited = this.#comeback?.book;
    this.#goal = this.#comeback?.place;
    this.#way = this.#recallWay();
    this.#setting = this.#recallSetting();
    const folders = this.#recall('folders');
    this.#folderView = FOLDER_VIEWS.find((view) => view === folders) ?? 'contents';
    this.#sounds = new Sounds(readSoundMode(memory.recall('sound')), this.#mood);
    const { openPage, pageLabel: label = 'Open its page' } = options;
    this.#note = new BookNote(
      this.#wording.back,
      () => this.putBack(),
      () => this.#writing?.begin(),
      openPage && { label, open: () => this.book && openPage(this.book) },
    );
    this.#frontispiece = new Frontispiece(options.title, options.title && '');
    host.classList.add('turner');
    host.append(this.#canvas, this.#frontispiece.element);
    this.ready = this.#begin();
    this.ready.catch(() => {});
  }

  /** The book in hand. */
  get book(): ShelfBook | undefined {
    return this.#visit?.book;
  }

  /** The session of the book in hand, from when it has left the shelf. */
  get session(): ReadingSession | undefined {
    return this.#visit?.session;
  }

  /** What is drawn and stored, for tuning and for finding leaks. */
  get statistics() {
    if (!this.#stage) return undefined;
    const { memory, programs } = this.#stage.renderer.info;
    return {
      ...memory,
      programs: programs?.length ?? 0,
      /** Whether the desk is there to be read at. */
      desk: this.#desk?.study !== undefined,
      /** Whether the first book can be opened without a stutter. */
      prepared: this.#rehearsed.has(this.#studioWay) && this.#prepared,
      ...this.#stage.furniture.scene.statistics,
    };
  }

  /** The way in which the next book will be read. */
  get way(): Way {
    return this.#way;
  }

  /**
   * Shows other books, or the same with other details. A book keeps its `id`.
   *
   * @param filing where they are in the cabinet, if that has changed too
   */
  setBooks(books: readonly ShelfBook[], filing = this.#filing): void {
    this.#books = books;
    this.#filing = filing;
    this.#offer();
    this.#rearrange();
    const stage = this.#stage;
    const book = this.#bookAwaited;
    if (stage && book && !this.#visit && !this.#blind)
      void this.#returnTo(stage, book).then(
        () => stage === this.#stage && this.#frontispiece.dismiss(),
      );
  }

  setMood(mood: Mood): void {
    this.#mood = mood;
    this.#idle = 0;
    // The light changes gradually only where the reader is; the other room stands still meanwhile.
    const unseen = this.#visit?.needsShelf === false && !this.#visit.linger(DUSK);
    this.#stage?.furniture.scene.setMood(mood, { immediate: unseen });
    this.#desk?.setMood(mood, { immediate: !this.#visit?.atDesk });
    this.#shelves?.setMood(mood);
    this.#sounds.setMood(mood);
  }

  /**
   * Takes a book from the shelf and opens it, or shows its covers if there is nothing in it to read. A book
   * already in hand is put back first. False if there is no such book.
   *
   * @param startAt a page to open at, as for a `ReadingSession`; by default where the reader left off
   */
  open(id: string, startAt?: StartAt): boolean {
    const stage = this.#stage;
    // Not what stands on the shelf: that may be on its way out, or not there before the book in hand is back.
    const book = this.#books.find((each) => each.id === id);
    if (!stage || !book || this.#blind) return false;
    if (this.#visit) {
      if (this.#visit.book.id === id && !this.#visit.leaving) return true;
      this.#next = { id, ...(startAt && { startAt }) };
      this.#leave();
      return true;
    }
    this.#take(stage, book, startAt);
    return true;
  }

  /** Shuts the book in hand and returns it to its place. */
  putBack(): void {
    this.#next = undefined;
    this.#leave();
  }

  /** Advances everything by `dt` seconds and draws it. Called by itself while the page can be seen. */
  step(dt: number): void {
    const stage = this.#stage;
    if (!stage) return;
    this.#idle = this.#visit?.idleAtDesk ? this.#idle + dt : 0;
    this.#nap += dt;
    const napping = this.#idle > IDLE;
    if (napping && this.#nap < NAP) return;
    dt = this.#nap;
    this.#nap = 0;
    this.#hearShelves(dt);
    const visit = this.#visit;
    // The renderer shares its materials for shadows between scenes, and has now to find its way back to these.
    if (this.#prepare(stage, dt)) stage.redrawShadows();
    const atShelf = !visit || visit.needsShelf;
    // Another resolution costs a moment too, and what is on its way is not to stop for it.
    const steady = !visit || (visit.atDesk && !visit.session!.travelling);
    const telling = this.#drew && this.#prepared;
    this.#drew = false;
    if (steady && stage.adapt(telling)) this.#resized();
    visit?.prepare(dt);
    this.#newNote?.step();
    stage.furniture.scene.hurried = visit !== undefined && !visit.leaving && !this.#unveil;
    if (atShelf || this.#unveil) stage.step(dt);
    if (visit && !visit.step(dt)) return;
    if (this.#unveil) {
      const patient = performance.now() < this.#patientUntil;
      if (!visit?.legible && (patient || !visit?.session)) return;
      this.#unveil();
    }
    if (visit) {
      if (!visit.still) {
        visit.draw(dt);
        // How long the next frame is in coming would say nothing about the cost of this one.
        this.#drew = !napping;
      }
    } else if (!this.#unseen) this.#drew = stage.render(dt);
    this.#reading?.frame();
    this.#placeCaption(stage);
  }

  dispose(): void {
    this.#pause();
    if (this.#comeback) this.#comeback.left = true;
    this.#unveil?.();
    this.#abort.abort();
    this.#scene.abort();
    clearTimeout(this.#waiting);
    clearTimeout(this.#leisure);
    clearTimeout(this.#dwell);
    this.#hints.withdraw();
    this.#forgetWriting();
    this.#reading?.dispose();
    this.#visit?.dispose();
    this.#visit = undefined;
    this.#sounds.suspend();
    this.#label?.leave();
    this.#newNote?.dispose();
    this.#field?.dispose();
    this.#shelves?.dispose();
    this.#putAway();
    this.#layouts?.dispose();
    this.#stage?.dispose();
    this.#stage = undefined;
    for (const part of [this.#canvas, this.#frontispiece, this.#hints, this.#note])
      ('element' in part ? part.element : part).remove();
    this.#host.classList.remove('turner');
    this.#host.removeAttribute('data-reading');
  }

  async #begin(): Promise<void> {
    const frontispiece = this.#frontispiece;
    try {
      if (!document.createElement('canvas').getContext('webgl2')) {
        throw new Error(
          'The library is drawn by your graphics hardware through WebGL 2, and this browser is not offering it. ' +
            'Turning on hardware acceleration in the browser’s settings usually helps.',
        );
      }
      const book = this.#bookAwaited;
      if (book) {
        frontispiece.setTitle(book.title, book.author);
        import('./bench.ts').catch(() => {});
      }
      frontispiece.progress(0.2);
      if (this.#isCabinet) this.#cabinets = await import('./filing-cabinet.ts');
      if (this.#abort.signal.aborted) return;
      const stage = this.#build();
      this.#furnish();
      this.#listen();
      this.#attend(stage);
      this.#resume();
      frontispiece.progress(0.6);
      const returned = book && this.#returnTo(stage, book);
      if (!(await this.#show(stage))) return;
      await returned;
      if (stage !== this.#stage) return;
      if (!book) setTimeout(() => (this.#awaited = this.#goal = undefined), RETURN);
      frontispiece.dismiss();
      const press = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
      if (this.#books.length && !this.#visit)
        this.#hints.offer(this.#wording.first.skill, `${press} ${this.#wording.first.text}`, 1800);
    } catch (error) {
      console.error(error);
      frontispiece.explain(
        'The library could not be opened',
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  }

  #build(): LibraryStage {
    return (this.#stage = new LibraryStage({
      canvas: this.#canvas,
      quality: this.#quality,
      furnish: (floor) => this.#makeFurniture(floor),
    }));
  }

  get #letters(): Letters {
    return this.#isCabinet ? 'notes' : 'print';
  }

  get #isCabinet(): boolean {
    return this.#options.furnishing === 'cabinet';
  }

  #makeFurniture(floor: Floor): Furniture {
    const options = this.#options;
    const { artwork } = options;
    const common = {
      books: this.#books,
      mood: this.#mood,
      quality: this.#quality,
      setting: this.#careful ? 'plain' : this.#setting,
      ...(artwork && { artwork }),
      ...(options.coverUrl && {
        renewCover: (id: string, failed: string) => options.coverUrl!(id, failed),
      }),
      ...(options.iconUrl && {
        renewIcon: (id: string, failed: string) => options.iconUrl!(id, failed),
      }),
      onSelect: (id: string) => void this.open(id),
    };
    if (this.#cabinets) {
      const writingDesk = {
        shadowMap: DESK_SHADOWS[this.#quality],
        lit: this.#recall('lamp') !== false,
        onSwitch: (on: boolean) => {
          this.#keep('lamp', on);
          this.#sounds.lamp(on);
        },
      };
      return new this.#cabinets.FilingCabinet(floor, {
        ...common,
        writingDesk,
        folderView: this.#folderView,
        filing: () => this.#filing,
      });
    }
    return new Bookshelf(floor, {
      ...common,
      arrange: (books) => arrange(books, { ...options.arrangement, ...this.#choices }),
    });
  }

  /** Whether to do with less, on a device that has run out of memory. Others have other reasons to begin anew. */
  get #careful(): boolean {
    return this.#comeback?.careful === true && matchMedia('(pointer: coarse)').matches;
  }

  get #quality(): Quality {
    return this.#careful ? 'least' : (this.#options.quality ?? chooseQuality());
  }

  get #bookAwaited(): ShelfBook | undefined {
    const book = this.#books.find(({ id }) => id === this.#awaited);
    return book && this.#canRead(book) ? book : undefined;
  }

  /** Shows a book open at its page, as if it had been all along. Resolves when it can be read, or cannot be had. */
  async #returnTo(stage: LibraryStage, book: ShelfBook): Promise<void> {
    this.#awaited = undefined;
    this.#frontispiece.cover(book.title, book.author);
    this.#frontispiece.progress(0.6);
    stage.browser.show(book.id, { immediate: true });
    this.#patientUntil = performance.now() + RETURN;
    const legible = new Promise<void>((resolve) => {
      this.#unveil = () => {
        this.#unveil = undefined;
        resolve();
      };
    });
    this.#take(stage, book, undefined, true);
    await legible;
  }

  /** Has the first picture drawn, and begins what can wait until then. False if there is no more need. */
  async #show(stage: LibraryStage): Promise<boolean> {
    this.#unseen = true;
    await stage.furniture.scene.ready;
    if (stage !== this.#stage) return false;
    await stage.compile();
    if (stage !== this.#stage) return false;
    this.#unseen = false;
    // While nobody sees it: the programs for these are made on the spot.
    stage.redrawShadows();
    stage.render(0);
    this.#leisure = setTimeout(() => this.#prepareReading(stage), LEISURE);
    return true;
  }

  /**
   * Everything on the graphics card is gone. Browsers may take it away from a page in the background, or when memory
   * runs short. All is built again behind the title page, and the book is opened where it was.
   */
  async #recover(): Promise<void> {
    const visit = this.#visit;
    const book = visit && !visit.leaving && !visit.session?.sealed ? visit.book : undefined;
    this.#blind = true;
    this.#pause();
    if (!document.hidden) this.#comeback?.interrupted();
    this.#frontispiece.cover(book?.title ?? this.#options.title, book?.author);
    this.#next = undefined;
    this.#endVisit();
    clearTimeout(this.#leisure);
    this.#scene.abort();
    this.#putAway();
    this.#shelves?.setCaption(null);
    this.#anchor = undefined;
    this.#stage?.dispose();
    this.#stage = undefined;
    const { signal } = this.#abort;
    for (const [attempt, pause] of RETRIES.entries()) {
      await new Promise((resolve) => setTimeout(resolve, pause));
      await seen(signal);
      if (signal.aborted) return;
      const canvas = newCanvas(this.#wording.picture);
      this.#canvas.replaceWith(canvas);
      this.#canvas = canvas;
      this.#scene = new AbortController();
      try {
        const stage = this.#build();
        this.#attend(stage);
        this.#blind = false;
        this.#resume();
        const again = book && this.#books.find(({ id }) => id === book.id);
        const returned = again && this.#returnTo(stage, again);
        if (!(await this.#show(stage))) return;
        await returned;
        if (stage === this.#stage) this.#frontispiece.dismiss();
        return;
      } catch (error) {
        if (attempt < RETRIES.length - 1) continue;
        console.error(error);
        this.#frontispiece.explain(
          'One moment',
          'The graphics hardware was called away. Your place in the book has been kept.',
          { label: 'Open the library again', run: () => location.reload() },
        );
      }
    }
  }

  /** Has the book in hand vanish. */
  #endVisit(): void {
    const visit = this.#visit;
    this.#visit = undefined;
    this.#cues = [];
    clearTimeout(this.#waiting);
    this.#unveil?.();
    this.#hints.withdraw();
    this.#note.hide();
    this.#forgetNewNote();
    this.#forgetWriting();
    this.#reading?.dispose();
    this.#reading = undefined;
    visit?.dispose();
    if (this.#shelves) this.#shelves.hidden = false;
  }

  /** Builds the shelves in other surroundings. The last picture of the old ones stays up until they can be seen. */
  async #move(): Promise<void> {
    const old = { stage: this.#stage!, canvas: this.#canvas };
    this.#moving = true;
    clearTimeout(this.#leisure);
    this.#scene.abort();
    this.#scene = new AbortController();
    this.#putAway();
    this.#shelves!.setCaption(null);
    this.#anchor = undefined;
    this.#canvas = newCanvas(this.#wording.picture);
    old.canvas.before(this.#canvas);
    try {
      const stage = this.#build();
      this.#attend(stage);
      await this.#show(stage);
    } catch (error) {
      console.error(error);
      this.#frontispiece.explain('The library could not be opened', messageOf(error));
    } finally {
      old.stage.dispose();
      old.canvas.remove();
      this.#moving = false;
    }
  }

  /** Disposes of all that depends on the present renderer, but for the shelves. */
  #putAway(): void {
    this.#drawerMenu?.close();
    this.#drawerMenu = undefined;
    for (const work of Object.values(this.#preparations)) work.dispose();
    this.#preparations = newPreparations();
    this.#desk?.dispose();
    this.#desk = undefined;
    this.#equipment?.studio.dispose();
    this.#equipment = undefined;
    this.#equipping = undefined;
    this.#rehearsed.clear();
    this.#rehearsing.clear();
  }

  #furnish(): void {
    const consider = (book: ShelfBook | null) => {
      const stage = this.#stage!;
      if (this.#visit) return;
      stage.furniture.consider(book?.id ?? null);
    };
    const shelves = new ShelfInterface(
      this.#host,
      {
        search: (query) => findBooks(this.#books, query, 6),
        consider,
        choose: (book) => this.open(book.id),
        back: () => this.#stepBack(),
        arrange: (option, by) => this.#arrange(option, by),
        way: this.#options.way || this.#isCabinet ? () => this.#changeWay() : undefined,
        folders: this.#isCabinet ? () => this.#changeFolderView() : undefined,
        setting: this.#options.chooseSetting ? () => this.#changeSetting() : undefined,
        light: () => this.#changeLight(),
        sound: () => {
          this.#sounds.mode = nextSoundMode(this.#sounds.mode);
          memory.keep('sound', this.#sounds.mode);
          shelves.setSound(this.#sounds.mode);
        },
      },
      this.#wording,
      this.#isCabinet ? [] : SHELF_OPTIONS,
    );
    this.#shelves = shelves;
    shelves.setChoices(this.#choices);
    shelves.setMood(this.#mood);
    shelves.setWay(this.#way);
    shelves.setFolderView(this.#folderView);
    shelves.setSurroundings(this.#setting);
    shelves.setSound(this.#sounds.mode);
    this.#host.append(this.#hints.element, this.#note.element);
    if (this.#options.filer && this.#isCabinet)
      this.#host.append((this.#field = new TitleField()).element);
  }

  /** To the page. */
  #listen(): void {
    const options = { signal: this.#abort.signal };
    for (const gesture of ['pointerup', 'keydown'] as const)
      this.#host.addEventListener(gesture, () => this.#sounds.unlock(), {
        capture: true,
        ...options,
      });

    for (const deed of ['pointerdown', 'wheel', 'keydown'] as const)
      this.#host.addEventListener(deed, () => (this.#awaited = this.#goal = undefined), {
        capture: true,
        passive: true,
        ...options,
      });
    const away = () => this.#comeback && (this.#comeback.left = true);
    const back = () => this.#comeback && (this.#comeback.left = document.hidden);
    window.addEventListener('pagehide', away, options);
    window.addEventListener('pageshow', back, options);
    document.addEventListener('visibilitychange', back, options);

    for (const sign of ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const)
      this.#host.addEventListener(sign, () => (this.#idle = 0), {
        capture: true,
        passive: true,
        ...options,
      });

    (this.#options.keys ?? this.#host).addEventListener(
      'keydown',
      (event) => this.#onKey(event as KeyboardEvent),
      options,
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          this.#pause();
          this.#sounds.suspend();
        } else {
          this.#resume();
          if (navigator.userActivation?.hasBeenActive) this.#sounds.unlock();
        }
      },
      options,
    );
  }

  /** To the canvas and the shelves on it. */
  #attend(stage: LibraryStage): void {
    const options = { signal: this.#scene.signal };
    const canvas = this.#canvas;
    this.#goal ??= this.#place;
    this.#seek(stage);
    stage.furniture.watch({
      caption: (caption) => {
        if (stage !== this.#stage) return;
        this.#shelves!.setCaption(caption);
        this.#anchor = caption?.anchor.clone();
        this.#expect(caption?.id);
      },
      place: () => {
        if (stage !== this.#stage) return;
        this.#drawerMenu?.close();
        this.#lookAround(true);
      },
      sound: (...motion) => this.#sounds.furniture(...motion),
      newNote: (drawerId, taken) => this.#beginNote(stage, drawerId, taken),
      label: (drawerId) => this.#beginLabel(drawerId),
      caret: (anchor, offset) => this.#field?.focus({ anchor, offset }),
      menu: (request) => this.#drawerMenu?.show(request),
      icon: (drawerId) => void this.#drawerMenu?.pickIcon(drawerId),
    });
    const cabinet = this.#cabinet;
    if (cabinet && this.#options.filer)
      this.#drawerMenu = new this.#cabinets!.DrawerMenu({
        host: this.#host,
        cabinet,
        label: () => this.#label,
        setIcon: (drawerId, emoji) => void this.#setIcon(drawerId, emoji),
        tell: (message) => this.#tellFailure(message),
      });
    this.#offer();
    this.#lookAround();
    const observer = new ResizeObserver(() => {
      stage.resize();
      this.#resized();
    });
    observer.observe(canvas);
    options.signal.addEventListener('abort', () => observer.disconnect());

    // A click that took the book is not also a click beside it.
    let press: { visit: Visit | undefined; x: number; y: number } | undefined;
    canvas.addEventListener(
      'pointerdown',
      ({ clientX: x, clientY: y }) => {
        press = { visit: this.#visit, x, y };
        this.#shelves?.showPanel(false);
      },
      options,
    );
    canvas.addEventListener(
      'click',
      ({ clientX: x, clientY: y }) => {
        const visit = this.#visit;
        if (!visit || press?.visit !== visit) return;
        if (Math.hypot(x - press.x, y - press.y) >= DRAG || visit.hurry()) return;
        if (!visit.leaving) this.#clicked(visit, x, y);
      },
      options,
    );
    canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        event.preventDefault();
        void this.#recover();
      },
      options,
    );
  }

  /** On the canvas, with a book in hand that has not been opened. */
  #clicked(visit: Visit, x: number, y: number): void {
    const { session } = visit;
    if (!session || session.travelling || session.book.state.phase !== 'closed') return;
    // A title half written is not lost by a slip.
    if (this.#newNote?.isBlank && this.#newNote.hasWords) return;
    if (!session.hits(x, y)) this.putBack();
    else if (session.sealed) session.turnOver();
  }

  #onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key } = event;
    const visit = this.#visit;
    const isPress = (key === 'Enter' || key === ' ') && !event.repeat;
    if (isPress && !(event.target instanceof HTMLButtonElement) && visit?.hurry())
      return event.preventDefault();
    if (visit && !visit.leaving) {
      // An open book has keys of its own; see `ReadingInterface`.
      if (this.#reading) return;
      if (key === 'Escape') this.putBack();
      else if (visit.session?.sealed && /^(Arrow|Page|[ ]$|Enter)/.test(key))
        visit.session.turnOver();
      else return;
      event.preventDefault();
    } else if (key === 'Escape' && this.#shelves?.panelOpen) {
      this.#shelves.showPanel(false);
    } else if (key === 'Escape') {
      if (this.#stage?.furniture.back()) event.preventDefault();
    } else if (/^[\p{L}\p{N}]$/u.test(key) && !(event.target instanceof HTMLInputElement)) {
      if (key !== 'n' || !this.#cabinet?.newNote()) this.#shelves?.finder.begin(key);
      event.preventDefault();
    }
  }

  /** Shows where in the furniture the reader is, and remembers it. */
  #lookAround(elsewhere = false): void {
    const { furniture } = this.#stage!;
    const isLettering = this.#cabinet?.isLettering === true;
    if (!isLettering) this.#label?.leave();
    this.#host.toggleAttribute('data-lettering', isLettering);
    this.#shelves!.setWhereabouts(furniture.within);
    this.#shelves!.setEntries(
      furniture
        .entries((book) => this.#canRead(book))
        .map(({ choose, ...entry }) => ({ ...entry, choose: () => this.#onceBack(choose) })),
      elsewhere,
    );
    if (this.#goal === undefined) this.#place = furniture.place;
    if (this.#comeback) this.#comeback.at = this.#goal ?? this.#place;
    if (elsewhere) this.#hints.learned(this.#wording.first.skill);
  }

  /** Fetches the text of a book when the reader seems to be about to take it. */
  #expect(id: string | undefined): void {
    clearTimeout(this.#dwell);
    const book = id !== undefined && this.#books.find((each) => each.id === id);
    if (!book || this.#visit || !this.#canRead(book)) return;
    this.#dwell = setTimeout(() => {
      if (this.#visit || (this.#ahead?.book === book && performance.now() < this.#ahead.until))
        return;
      const words = this.#options.loadText(book);
      const ahead = (this.#ahead = { book, words, until: performance.now() + FRESH });
      words.catch(() => this.#ahead === ahead && (this.#ahead = undefined));
    }, DWELL);
  }

  /** The words of a book that is taken: those fetched ahead serve once. */
  #loadText(book: ShelfBook): Promise<Book | string> {
    const { book: expected, words, until } = this.#ahead ?? {};
    this.#ahead = undefined;
    const isAhead = expected === book && performance.now() < until!;
    return isAhead ? words! : this.#options.loadText(book);
  }

  /** Goes back to where the reader was, if that is there. */
  #seek(stage: LibraryStage): void {
    if (this.#goal !== undefined && stage.furniture.returnTo(this.#goal)) this.#goal = undefined;
  }

  #stepBack(): void {
    this.#onceBack(() => {
      this.#stage?.furniture.back();
      // The button may have gone with the last step.
      if (!this.#stage?.furniture.within.length) this.#canvas.focus({ preventScroll: true });
    });
  }

  /** Has the furniture stay as it is until a notebook that comes from its desk has found its place there. */
  #onceBack(deed: () => void): void {
    if (this.#visit?.isReturning) void this.#visit.over.then(deed);
    else deed();
  }

  #take(stage: LibraryStage, book: ShelfBook, startAt?: StartAt, open = false): void {
    const { furniture } = stage;
    const { coverFor } = furniture;
    const text = this.#textOf(book, furniture);
    const saver = this.#canRead(book) ? this.#options.saver?.(book) : undefined;
    if (saver) text.writable = true;
    stage.furniture.approach?.(book.id);
    const visit = this.#setOut(
      stage,
      {
        book,
        text,
        ...(coverFor && { coverFor: (size) => coverFor.call(furniture, book, size) }),
        ...(startAt && { startAt }),
        open,
      },
      (session) => saver && void this.#offerWriting(visit, session, saver),
    );
    if (this.#comeback) this.#comeback.open = this.#canRead(book) ? book.id : undefined;
    this.dispatchEvent({ type: 'take', book });
  }

  #setOut(
    stage: LibraryStage,
    options: Pick<
      VisitOptions,
      'book' | 'text' | 'coverFor' | 'startAt' | 'open' | 'taken' | 'lettering' | 'onCover'
    >,
    onSession: (session: ReadingSession) => void,
  ): Visit {
    this.#returnFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // What has the focus is about to be put out of reach. Before anything on the page is changed, moving it costs no
    // new layout.
    this.#canvas.focus({ preventScroll: true });
    const { openLink } = this.#options;
    this.#prepareReading(stage);
    const visit = new Visit({
      stage,
      equipment: this.#equip(stage),
      rehearsed: () => this.#rehearsed.has(this.#studioWay),
      desk: this.#way === 'full' ? (stage.furniture.desk ?? this.#desk) : undefined,
      type: this.#type,
      ...options,
      onLink: openLink ?? ((href) => window.open(href, '_blank', 'noopener')),
      hear: (kind, after) => this.#cues.push({ kind, after }),
      onSession: (session) => {
        this.#receive(visit, session);
        onSession(session);
      },
      onFailure: (error) => {
        console.error(error);
        if (this.#visit !== visit) return;
        this.#unveil?.();
        this.putBack();
        this.#hints.offer('failure', this.#wording.failure, 0, 8000);
      },
    });
    this.#visit = visit;
    stage.browser.enabled = false;
    this.#hints.learned(this.#wording.first.skill);
    this.#shelves!.hidden = true;
    this.#note.show();
    void visit.over.then(() => this.#visit === visit && this.#onReturn(visit));
    clearTimeout(this.#waiting);
    const tell = () => {
      if (this.#visit !== visit || visit.session || visit.leaving) return;
      if (visit.awaitsDesk) this.#note.say('Making the desk ready…');
      else this.#waiting = setTimeout(tell, 500);
    };
    this.#waiting = setTimeout(tell, PATIENCE);
    return visit;
  }

  get #cabinet(): FilingCabinet | undefined {
    const furniture = this.#stage?.furniture;
    return this.#cabinets && furniture instanceof this.#cabinets.FilingCabinet
      ? furniture
      : undefined;
  }

  /** Has the cabinet offer what its filer can do just now. */
  #offer(): void {
    const { createNote, createTag, renameTag, setTagIcon } = this.#options.filer ?? {};
    const offers = {
      notes: !!createNote,
      drawers: !!createTag,
      names: !!renameTag,
      icons: !!setTagIcon,
    };
    if (this.#cabinet) this.#cabinet.offers = offers;
  }

  /** Has the filer do something, and tells the reader why if it will not. */
  async #ask<Result>(
    deed: (filer: Filer) => Promise<Result> | undefined,
    tell: (message: string) => void,
  ): Promise<Result> {
    try {
      const result = await deed(this.#options.filer!);
      if (result === undefined) throw new Error('That cannot be done here any more.');
      return result;
    } catch (error) {
      console.warn(error);
      this.#offer();
      tell(messageOf(error));
      throw error;
    }
  }

  /** Until the source tells of it, which may take a while. */
  #refile({ books, filing }: Cabinetful): void {
    this.#books = books;
    this.#filing = filing;
    this.#rearrange();
  }

  /** The book in hand has got another title from its reader. */
  #retitle(visit: Visit, title: string): void {
    const book = { ...visit.book, title };
    const books = this.#books.map((each) => (each.id === book.id ? book : each));
    const filing = this.#cabinet
      ? withBook({ books: this.#books, filing: this.#filing }, book).filing
      : this.#filing;
    visit.adopt(book);
    this.#cabinet?.adopt(book);
    if (this.#cabinet) void visit.redress();
    this.#refile({ books, filing });
  }

  /** The reader has taken a blank notebook: its title is written on its cover, then it opens. */
  #beginNote(
    stage: LibraryStage,
    drawerId: string,
    taken: Taken & { dimensions: NotebookDimensions },
  ): void {
    const cabinet = this.#cabinet;
    const { filer, saver, loadImage } = this.#options;
    if (!cabinet || !this.#field || !filer || this.#blind || this.#visit)
      return void stage.browser.putBack();
    const tagIds = drawerId === UNFILED_DRAWER ? [] : [drawerId];
    let settle!: (book: ShelfBook) => void;
    const made = new Promise<ShelfBook>((resolve) => (settle = resolve));
    let words: Promise<Book | string> | undefined;
    const text: ReadingText = {
      // Those of the note, once there is one.
      get id() {
        return visit.book.id;
      },
      get title() {
        return visit.book.title;
      },
      author: '',
      book: () => (words ??= made.then((book) => this.#loadText(book))),
      binding: (leafCount) => cabinet.dimensionsOf(taken.book, leafCount),
      writable: saver !== undefined,
      ...(loadImage && { loadImage: async (src: string) => loadImage(await made, src) }),
    };
    const visit: Visit = this.#setOut(
      stage,
      {
        book: taken.book,
        text,
        taken,
        lettering: true,
        // Past the pages before the first that can be written on.
        startAt: (folios) => folios.indexOf('1'),
        onCover: (cover) => 'plastic' in cover && (note.cover = cover),
      },
      (session) => {
        note.attend(session, visit.atDesk ? cabinet.desk : undefined);
        // Someone types faster than the notebook gets there.
        if (!visit.isLettering) write(session);
      },
    );
    clearTimeout(this.#waiting);
    const write = (session: ReadingSession) => {
      const itsSaver = saver?.(visit.book);
      if (itsSaver) void this.#offerWriting(visit, session, itsSaver, true);
      else this.#field?.end();
    };
    const note = (this.#newNote = new this.#cabinets!.NewNote({
      field: this.#field,
      book: taken.book,
      dimensions: taken.dimensions,
      canvas: this.#canvas,
      create: (title, color) => {
        this.#note.say('');
        return this.#ask(
          (filer) => filer.createNote?.({ title, tagIds, ...(color && { color }) }),
          (message) => {
            if (this.#visit !== visit) return;
            this.#hints.withdraw();
            this.#note.say(message);
          },
        );
      },
      onMade: (book) => {
        const isHere = this.#visit === visit && !visit.leaving;
        if (isHere) {
          visit.adopt(book);
          cabinet.adopt(book);
          this.#hints.learned('title');
        }
        this.#refile(withNote({ books: this.#books, filing: this.#filing }, book, tagIds));
        if (!isHere) return;
        if (this.#comeback) this.#comeback.open = book.id;
        this.dispatchEvent({ type: 'take', book });
        settle(book);
        if (visit.session) write(visit.session);
      },
      onCancel: () => this.putBack(),
    }));
    this.#hints.offer('title', 'Type a title, then press Enter', 900);
  }

  /** The reader wants to write on the card of a drawer. */
  #beginLabel(drawerId: string | null): void {
    const cabinet = this.#cabinet;
    if (!cabinet || !this.#field) return;
    const tell = (message: string) => this.#tellFailure(message);
    const change = (tag: FilingTag) => this.#changeTag(tag);
    this.#label = new this.#cabinets!.DrawerLabel({
      field: this.#field,
      cabinet,
      drawerId,
      create: async (wanted) => {
        const tag = await this.#ask((filer) => filer.createTag?.(wanted), tell);
        change(tag);
        this.#hints.learned('name');
        return tag;
      },
      rename: async (id, title) => {
        await this.#ask((filer) => filer.renameTag?.(id, title).then(() => true), tell);
        change({ id, title });
      },
      onEnd: () => {
        this.#label = undefined;
        this.#drawerMenu?.close();
        this.#hints.withdraw();
        this.#canvas.focus({ preventScroll: true });
      },
    });
    this.#hints.offer('name', 'Type a name, then press Enter', 900);
  }

  #changeTag(tag: FilingTag): void {
    this.#refile(withTag({ books: this.#books, filing: this.#filing }, tag));
  }

  #tellFailure(message: string): void {
    this.#hints.withdraw();
    this.#hints.offer('failure', message, 0, 8000);
  }

  /** The drawer has it at once, and the old one again if it cannot be kept. */
  async #setIcon(id: string, emoji: string): Promise<void> {
    const now = () => this.#filing.drawers.find((drawer) => drawer.id === id);
    const old = now();
    if (!old || (old.icon && 'emoji' in old.icon && old.icon.emoji === emoji)) return;
    this.#changeTag({ id, title: old.title, icon: { emoji } });
    try {
      await this.#ask(
        (filer) => filer.setTagIcon?.(id, emoji).then(() => true),
        (message) => this.#tellFailure(message),
      );
    } catch {
      const drawer = now();
      // Unless it has another one by now.
      if (drawer?.icon && 'emoji' in drawer.icon && drawer.icon.emoji === emoji)
        this.#changeTag({ id, title: drawer.title, icon: old.icon });
    }
  }

  #receive(visit: Visit, session: ReadingSession): void {
    const { book } = visit;
    clearTimeout(this.#waiting);
    this.#note.say('');
    session.addEventListener('place', ({ page }) =>
      this.dispatchEvent({ type: 'place', book, page, session }),
    );
    if (session.sealed) {
      this.#explain(visit, 'Only the covers of this book are here.');
      return;
    }
    this.#reading = new this.#equipment!.bench.ReadingInterface({
      session,
      root: this.#host,
      canvas: this.#canvas,
      keys: this.#options.keys ?? this.#host,
      type: this.#type,
      letters: this.#letters,
      typeDefaults: this.#options.type,
      sounds: this.#sounds,
      hints: this.#hints,
      leave: () => (this.#writing?.active ? void this.#writing.end() : this.putBack()),
      write: () => this.#writing?.begin(),
      light: visit.atDesk ? () => this.#changeLight() : undefined,
      onType: (type) => (this.#type = type),
    });
    for (const news of ['phase', 'layout'] as const)
      session.addEventListener(news, () => this.#note.say(''));
    clearTimeout(this.#waiting);
    this.#waiting = setTimeout(() => {
      if (!visit.isLettering && !session.summary && !session.legible)
        this.#note.say('Setting the type…');
    }, PATIENCE);
    session.ready.catch((error: unknown) => {
      if (this.#visit !== visit || visit.leaving) return;
      console.error(error);
      this.#unveil?.();
      if (session.book.state.phase === 'open') session.close();
      session.seal();
      this.#reading?.dispose();
      this.#reading = undefined;
      // What `fetch` throws without a network means nothing to a reader.
      const lost = error instanceof TypeError;
      this.#explain(visit, lost ? 'The text could not be fetched.' : messageOf(error));
    });
  }

  /** @param atOnce begins it as soon as the book is open */
  async #offerWriting(
    visit: Visit,
    session: ReadingSession,
    saver: BookSaver,
    atOnce = false,
  ): Promise<void> {
    try {
      const words = session.text.book;
      const [editing, book] = await Promise.all([
        import('@turner/editing'),
        typeof words === 'function' ? words() : words,
        session.ready,
      ]);
      if (this.#visit !== visit || visit.leaving) return;
      if (!book || typeof book === 'string' || !editing.isWritable(book)) return;
      const host = this.#host;
      this.#note.writable = true;
      this.#writing = new Writing({
        session,
        book,
        saver,
        editing,
        ...(this.#options.mentionable && {
          notes: () => this.#books.filter(({ id }) => id !== visit.book.id),
        }),
        onChange: (active) => {
          host.toggleAttribute('data-writing', active);
          this.#hints.withdraw();
          this.#idle = 0;
          if (active) {
            this.#hints.learned('write');
            // Fingers go on swiping.
            if (matchMedia('(pointer: fine)').matches)
              this.#hints.offer(
                'turn while writing',
                `Hold ${TURN_KEY.name} and drag to turn a page`,
                1500,
                8000,
              );
          }
          if (!active) this.#canvas.focus({ preventScroll: true });
        },
        onStroke: () => (this.#idle = 0),
        onTitle: (title) => this.#retitle(visit, title),
        onRefusal: (message) => {
          this.#note.writable = false;
          this.#note.say(message);
        },
      });
      host.append(this.#writing.bar.element);
      const prepare = () => {
        session.removeEventListener('rest', prepare);
        editing.prepareWriting(session, book).catch((error: unknown) => console.warn(error));
      };
      if (session.idle) prepare();
      else session.addEventListener('rest', prepare);
      // One piece of advice at a time: first how to turn a page.
      const advise = () => {
        if (this.#writing?.active || !this.#hints.knows('turn')) return;
        this.#hints.offer('write', 'Choose Write to add something of your own', 4000, 8000);
      };
      session.addEventListener('place', advise);
      session.addEventListener('hold', ({ active }) => {
        if (active && this.#writing?.active) this.#hints.learned('turn while writing');
      });
      if (atOnce) this.#beginWhenOpen(session);
      else advise();
    } catch (error) {
      // The book can be read without it, and who reads it is told elsewhere if its text was not to be had.
      console.warn(error);
    }
  }

  #beginWhenOpen(session: ReadingSession): void {
    const begin = () => {
      const { phase, settled } = session.book.state;
      if (phase !== 'open' || !settled) return;
      session.removeEventListener('rest', begin);
      this.#writing?.begin();
      // Not before the writer has the focus, and with it the keyboard of a phone.
      this.#field?.end();
    };
    session.addEventListener('rest', begin);
    begin();
  }

  #forgetWriting(): void {
    this.#writing?.dispose();
    this.#writing = undefined;
  }

  #forgetNewNote(): void {
    this.#newNote?.dispose();
    this.#newNote = undefined;
  }

  /** Says why a book stays shut, and where else to look. */
  #explain(visit: Visit, reason: string): void {
    clearTimeout(this.#waiting);
    const { book } = visit;
    let link: HTMLElement | undefined;
    // With `openPage` there is a button for that already.
    if (!this.#options.openPage && book.url && /^https?:/i.test(book.url)) {
      const { host } = new URL(book.url);
      const name = host.replace(/^www\./, '');
      link = element('a', { href: book.url, target: '_blank', rel: 'noopener' }, `See ${name}`);
    }
    this.#note.say(reason, link);
  }

  #leave(): void {
    const visit = this.#visit;
    if (!visit || visit.leaving) return;
    if (this.#comeback) this.#comeback.open = undefined;
    clearTimeout(this.#waiting);
    const written = this.#writing?.active ? this.#writing.end() : undefined;
    this.#forgetNewNote();
    this.#forgetWriting();
    this.#reading?.withdraw();
    this.#hints.withdraw();
    this.#note.hide();
    this.#shelves!.hidden = false;
    visit.leave(written);
    // Another book can be asked for already.
    this.#stage!.browser.enabled = !visit.isReturning;
  }

  #onReturn(visit: Visit): void {
    this.#visit = undefined;
    this.#reading?.dispose();
    this.#reading = undefined;
    this.#stage!.browser.enabled = true;
    this.#stage!.invalidate();
    if (this.#overdue) this.#rearrange();
    const next = this.#next;
    this.#next = undefined;
    if (next && this.open(next.id, next.startAt)) return;
    if (this.#returnFocus?.isConnected && document.activeElement === this.#canvas)
      this.#returnFocus.focus({ preventScroll: true });
    if (!visit.isLettering) this.dispatchEvent({ type: 'return', book: visit.book });
  }

  #hearShelves(dt: number): void {
    for (const cue of this.#cues) if ((cue.after -= dt) <= 0) this.#sounds.handle(cue.kind);
    this.#cues = this.#cues.filter(({ after }) => after > 0);
  }

  /** After the shelves have been given another size or resolution. */
  #resized(): void {
    this.#idle = 0;
    this.#desk?.study?.resize();
    this.#visit?.resize();
  }

  #changeLight(): void {
    this.setMood(this.#mood === 'afternoon' ? 'evening' : 'afternoon');
    this.#keep('mood', this.#mood);
  }

  #changeWay(): void {
    this.#way = this.#way === 'full' ? 'light' : 'full';
    this.#keep('way', this.#way);
    this.#shelves!.setWay(this.#way);
    this.#prepareReading(this.#stage!);
  }

  #changeFolderView(): void {
    this.#folderView = this.#folderView === 'contents' ? 'flick' : 'contents';
    this.#keep('folders', this.#folderView);
    this.#shelves!.setFolderView(this.#folderView);
    if (this.#cabinet) this.#cabinet.view = this.#folderView;
  }

  #changeSetting(): void {
    if (this.#moving || this.#visit) return;
    this.#setting = this.#setting === 'room' ? 'plain' : 'room';
    this.#keep('setting', this.#setting);
    this.#shelves!.setSurroundings(this.#setting);
    void this.#move();
  }

  #recallSetting(): Surroundings {
    const { setting = 'room', chooseSetting } = this.#options;
    const recalled = chooseSetting && this.#recall('setting');
    return SURROUNDINGS.find((value) => value === recalled) ?? setting;
  }

  /** What the reader has chosen for these shelves. */
  #recall(name: string): unknown {
    return memory.recall(this.#nameOf(name));
  }

  #keep(name: string, value: unknown): void {
    memory.keep(this.#nameOf(name), value);
  }

  #nameOf(name: string): string {
    const { memoryPrefix } = this.#options;
    return memoryPrefix ? `${memoryPrefix}:${name}` : name;
  }

  #recallWay(): Way {
    const { way = this.#isCabinet ? 'full' : undefined } = this.#options;
    if (!way) return 'light';
    const recalled = this.#recall('way');
    const chosen = WAYS.find((value) => value === recalled);
    if (this.#isCabinet) return chosen ?? (way === 'auto' ? 'full' : way);
    return chosen ?? (way === 'auto' ? chooseWay(this.#host) : way);
  }

  /** Has everything made ready that the first book would otherwise have to wait for, and the desk if it is wanted. */
  #prepareReading(stage: LibraryStage): void {
    // Whoever needs it hears of a failure, and it is tried again with the next book.
    this.#equip(stage)
      .then(({ studio }) => this.#rehearse(stage, studio))
      .catch(() => {});
    if (this.#way !== 'full' || this.#desk || this.#isCabinet) return;
    const desk = (this.#desk = new DeskRoom({
      canvas: this.#canvas,
      renderer: stage.renderer,
      quality: this.#quality,
      mood: this.#mood,
    }));
    this.#equip(stage)
      .then(({ studio }) => this.#preparations.desk.add(desk.prepare(studio)))
      .catch((error: unknown) => {
        console.warn(error);
        desk.failed = true;
        // Without what books are read with there was no use for it yet.
        if (!this.#equipment && this.#desk === desk) this.#desk = undefined;
      });
  }

  #equip(stage: LibraryStage): Promise<Equipment> {
    if (this.#equipping) return this.#equipping;
    const equipping = this.#fetchEquipment(stage);
    this.#equipping = equipping;
    equipping.catch(() => {
      if (this.#equipping === equipping) this.#equipping = undefined;
    });
    return equipping;
  }

  async #fetchEquipment(stage: LibraryStage): Promise<Equipment> {
    const [bench] = await Promise.all([import('./bench.ts'), ownHand.load()]);
    if (stage !== this.#stage) throw new Error('These shelves are no longer there');
    const { bookShadowMap, samples } = stage.quality;
    const studio = new bench.ReadingStudio(stage.renderer, {
      shadowMap: bookShadowMap,
      samples,
      binding: stage.furniture.binding,
    });
    this.#layouts ??= new bench.LayoutService();
    this.#equipment = { bench, studio, layouts: this.#layouts };
    this.#sounds.prepare();
    this.#lastRest = performance.now();
    const failed = (error: unknown) => console.warn(error);
    this.#preparations.book.add(stage.prepareShadows()).catch(failed);
    this.#preparations.book.add(stage.prepareDesk()).catch(failed);
    this.#rehearse(stage, studio);
    this.#preparations.pages.add(studio.practise()).catch(failed);
    this.#preparations.pages.add(this.#prepareType(bench, stage)).catch(failed);
    return this.#equipment;
  }

  /** Where a book is drawn, as far as the studio has to know: in the air, for a study too, or in the scene of the stage. */
  get #studioWay(): Way {
    return this.#isCabinet ? this.#way : 'light';
  }

  #rehearsing = new Set<Way>();

  /** Has all ready for books to be read the present way. */
  #rehearse({ scene, camera, furniture }: LibraryStage, studio: ReadingStudio): void {
    const way = this.#studioWay;
    if (this.#rehearsing.has(way)) return;
    this.#rehearsing.add(way);
    const { desk } = furniture;
    const work =
      way === 'full' && desk ? studio.prepareIn(scene, desk.bookAnchor, camera) : studio.prepare();
    this.#preparations.book
      .add(work)
      .catch((error: unknown) => console.warn(error))
      .finally(() => this.#rehearsed.add(way));
  }

  *#prepareType({ prepareType }: Equipment['bench'], stage: LibraryStage): Preparation {
    const book = this.#books.find((each) => this.#canRead(each));
    if (book) yield prepareType(this.#layouts!, this.#textOf(book, stage.furniture), this.#type);
  }

  /** Goes on with preparations if there is time. True if the picture on the canvas has suffered. */
  #prepare(stage: LibraryStage, dt: number): boolean {
    const { book, pages, desk } = this.#preparations;
    const visit = this.#visit;
    if (this.#prepared) return false;
    const now = performance.now();
    if (stage.resting) this.#lastRest = now;
    let next: Preparations | undefined;
    if (visit) {
      // Nothing is to interrupt what moves, but for what it has to wait for.
      if (visit.session || visit.leaving) return false;
      if (!book.finished) next = book;
      else if (visit.awaitsDesk) next = desk;
    } else if (stage.resting || now - this.#lastRest > RESTLESS)
      next = [book, pages, desk].find(({ finished }) => !finished);
    const pressure = this.#unveil ? 'unseen' : visit ? 'waiting' : 'resting';
    const time = Math.max(SPARE[pressure], SHARE[pressure] * dt * 1000);
    return next?.step(time) ?? false;
  }

  get #prepared(): boolean {
    return Object.values(this.#preparations).every(({ finished }) => finished);
  }

  #canRead(book: ShelfBook): boolean {
    return this.#options.canRead?.(book) ?? book.text !== undefined;
  }

  #textOf(book: ShelfBook, furniture: Furniture): ReadingText {
    const { id, title, author } = book;
    const { loadImage } = this.#options;
    const text: ReadingText = {
      id,
      title,
      author,
      // The furniture knows better how thick a notebook looks that has been taken out of it.
      ...(!this.#isCabinet && { pages: estimatePageCount(book) }),
      binding: (leafCount) => furniture.dimensionsOf(book, leafCount),
      ...(loadImage && { loadImage: (src: string) => loadImage(book, src) }),
    };
    if (this.#canRead(book)) {
      let words: Promise<Book | string> | undefined;
      text.book = () => (words ??= this.#loadText(book));
    }
    return text;
  }

  #arrange(option: ShelfOption, by: 1 | -1): void {
    this.#choices = changeShelf(this.#choices, option, by);
    this.#keep('shelves', this.#choices);
    this.#shelves!.setChoices(this.#choices);
    this.#rearrange();
  }

  #rearrange(): void {
    const stage = this.#stage;
    this.#overdue = this.#visit !== undefined;
    if (!stage || this.#overdue) return;
    stage.furniture.fill(this.#books);
    this.#seek(stage);
    this.#lookAround();
  }

  #placeCaption(stage: LibraryStage): void {
    if (!this.#anchor) return;
    const { x, y } = projected.copy(this.#anchor).project(stage.camera);
    this.#shelves!.placeCaption((x + 1) / 2, (1 - y) / 2);
  }

  #resume(): void {
    if (this.#frame || document.hidden || !this.#stage || this.#blind) return;
    this.#lastFrame = performance.now();
    const tick = (now: number) => {
      this.#frame = requestAnimationFrame(tick);
      const dt = this.#pace.step((now - this.#lastFrame) / 1000);
      this.#lastFrame = now;
      this.step(dt);
    };
    this.#frame = requestAnimationFrame(tick);
  }

  #pause(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }
}

/** Resolves when the page is, or comes, into view. */
function seen(signal: AbortSignal): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const settle = () => (signal.aborted || !document.hidden) && resolve();
    document.addEventListener('visibilitychange', settle, { signal });
    signal.addEventListener('abort', settle);
  });
}
