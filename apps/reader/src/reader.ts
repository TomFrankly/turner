import { BookInteraction, BookObject, spreadOfPage, type BookMotion } from '@octavo/book';
import type { CoverArt, TocEntry } from '@octavo/core';
import type { Mood, PageSide, Study } from '@octavo/scene';
import { Vector3 } from 'three';
import { bookDimensions } from './dimensions.ts';
import { PageGestures } from './page-gestures.ts';
import { listenForKeys, Presence, type Commands } from './input.ts';
import type { LayoutService } from './layout/client.ts';
import { Folios, sectionAt, type LayoutSummary } from './layout/folios.ts';
import type { BookManifest } from './manifest.ts';
import { memory } from './memory.ts';
import { BookSounds } from './sound.ts';
import { Contents } from './ui/contents.ts';
import { Controls } from './ui/controls.ts';
import { element } from './ui/dom.ts';
import { Hints } from './ui/hints.ts';

/** Frames narrower than this, width over height, show one page at a time. */
const SINGLE_PAGE_BELOW = 0.8;
/** Longest step given to the simulation, s. Slower frames than this play in slow motion. */
const MAX_STEP = 0.1;

export interface ReaderOptions {
  canvas: HTMLCanvasElement;
  root: HTMLElement;
  manifest: BookManifest;
  layout: LayoutService;
  cover: CoverArt;
  study: Study;
}

/** One book on the desk, and everything a reader can do with it. */
export class Reader {
  book!: BookObject;
  readonly #options: ReaderOptions;
  readonly #hints = new Hints('turner:learned');
  readonly #sounds = new BookSounds(memory.recall<boolean>('sound') ?? true);
  readonly #controls: Controls;
  readonly #contents = new Contents((entry) => this.#choose(entry));
  readonly #presence: Presence;
  readonly #spoken = element('div', {
    class: 'spoken',
    role: 'region',
    'aria-live': 'polite',
    'aria-label': 'Open pages',
  });
  readonly #stillness = matchMedia('(prefers-reduced-motion: reduce)');
  #interaction!: BookInteraction;
  #summary: LayoutSummary | undefined;
  #folios = new Folios([]);
  #mood: Mood = memory.recall<Mood>('mood') === 'evening' ? 'evening' : 'afternoon';
  /** The view chosen by hand; otherwise it follows from the shape of the window. */
  #chosenView: 'reading' | 'close' | undefined;
  /** Page being read when only one fits. */
  #side: PageSide = 'right';
  #lastSpread = 0;
  #spokenSpread = -1;
  #pageCount = 0;
  /** Speed of the fastest sheet since the last frame, cm/s, and where it was. */
  #rustle = 0;
  #rustleSide = 0;
  #lastFrame = 0;
  #frame = 0;

  constructor(options: ReaderOptions) {
    this.#options = options;
    const { canvas, root, manifest, study } = options;

    const commands: Commands = {
      next: () => this.#advance(1),
      previous: () => this.#advance(-1),
      first: () => this.goToPage(0),
      // The last recto; its verso and the endpaper lie one turn further on.
      last: () => this.goToPage(this.#pageCount - 2),
      leave: () => {
        if (this.#contents.open) this.#showContents(false);
        else this.book.close();
      },
      contents: () => this.#showContents(!this.#contents.open),
      view: () => this.#changeView(),
      light: () => this.#changeLight(),
      sound: () => {
        this.#sounds.on = !this.#sounds.on;
        memory.keep('sound', this.#sounds.on);
        this.#controls.setSound(this.#sounds.on);
      },
    };
    this.#controls = new Controls({
      ...commands,
      seek: (leavesTurned) => this.goToPage(2 * leavesTurned),
    });
    this.#controls.setSound(this.#sounds.on);
    this.#presence = new Presence(root, canvas, () => this.#interaction.active);
    listenForKeys(commands);
    root.append(this.#spoken, this.#hints.element, this.#contents.element, this.#controls.element);

    canvas.addEventListener('pointerdown', () => this.#showContents(false));
    for (const gesture of ['pointerup', 'keydown'] as const) {
      window.addEventListener(gesture, () => this.#sounds.unlock(), { capture: true });
    }
    window.addEventListener('hashchange', () => this.#followLink());
    window.addEventListener('resize', () => {
      study.resize();
      // Another shape may call for another view; the same view keeps the reader's own zoom.
      if (study.view !== 'desk' && study.view !== this.#view) this.#lookAtBook();
    });
    new PageGestures(canvas, {
      claims: (y) => this.#singlePage && this.book.state.phase === 'open' && this.#isOverBook(y),
      turnsLeaf: (direction) => direction > 0 === (this.#side === 'right'),
      advance: (direction) => this.#advance(direction),
    });

    study.setMood(this.#mood, { immediate: true });
    this.#pageCount = bookDimensions(manifest).leafCount * 2;
    this.#build(memory.recallPlace(manifest.id, this.#pageCount) ?? 0);
    this.#spoken.textContent = `${manifest.title}, by ${manifest.author}. The book is closed. Press the right arrow key to open it.`;
  }

  /** The text has been set: pages can be drawn, counted and found. */
  setLayout(summary: LayoutSummary): void {
    this.#summary = summary;
    this.#folios = new Folios(summary.folios);
    this.#controls.setLayout(summary, this.#folios);
    this.#contents.setEntries(summary.toc);

    const linked = this.#linkedPage();
    const wasOpen = this.book.state.phase !== 'closed';
    if (this.#pageCount !== summary.pageCount) {
      this.#pageCount = summary.pageCount;
      this.#build(linked ?? memory.recallPlace(this.#options.manifest.id, summary.pageCount) ?? 0);
      if (wasOpen) this.book.open();
    } else if (linked !== undefined && !wasOpen) {
      // The closed book looks the same from outside wherever its marker lies.
      this.#build(linked);
    }
    if (linked !== undefined) this.goToPage(linked);
    this.#onSpread();
  }

  start(): void {
    const press = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
    this.#hints.offer('open', `${press} the cover to open`, 1800);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.#pause();
        this.#sounds.suspend();
      } else {
        this.#resume();
        if (navigator.userActivation?.hasBeenActive) this.#sounds.unlock();
      }
    });
    if (!document.hidden) this.#resume();
  }

  goToPage(pageIndex: number): void {
    this.book.goToPage(pageIndex);
    this.#showSide(pageIndex % 2 === 1 ? 'left' : 'right');
  }

  get #view(): 'reading' | 'close' {
    return this.#chosenView ?? (innerWidth / innerHeight < SINGLE_PAGE_BELOW ? 'close' : 'reading');
  }

  get #singlePage(): boolean {
    return this.#view === 'close' && innerWidth / innerHeight < SINGLE_PAGE_BELOW;
  }

  /** The page that a place in the book is remembered and cited by. */
  get #page(): number {
    const { spread } = this.book.state;
    const page = this.#singlePage && this.#side === 'left' ? 2 * spread - 1 : 2 * spread;
    return Math.max(0, Math.min(page, this.#pageCount - 1));
  }

  /** Onward or back: to the facing page if only one is in view, otherwise to the next leaf. */
  #advance(direction: 1 | -1): void {
    const { phase, leftPage, rightPage } = this.book.state;
    const facing: PageSide = direction > 0 ? 'right' : 'left';
    const page = facing === 'right' ? rightPage : leftPage;
    if (this.#singlePage && phase === 'open' && this.#side !== facing && page !== null) {
      this.#showSide(facing);
      this.#onSpread();
    } else if (direction > 0) this.book.next();
    else this.book.previous();
  }

  #showSide(side: PageSide): void {
    const { leftPage, rightPage } = this.book.state;
    this.#side = leftPage === null ? 'right' : rightPage === null ? 'left' : side;
    this.#lookAtBook();
  }

  #lookAtBook(): void {
    const reading = this.#phase === 'opening' || this.#phase === 'open';
    this.#options.study.setView(reading ? this.#view : 'desk', { side: this.#side });
  }

  /** Whether a height on the screen, px, falls on the open pages. */
  #isOverBook(y: number): boolean {
    const { camera } = this.#options.study;
    const { pageHeight, leafCount, leafThickness } = this.book.dimensions;
    const [head, foot] = [-1, 1].map((end) => {
      const edge = new Vector3(0, (leafCount * leafThickness) / 2, (end * pageHeight) / 2).project(
        camera,
      );
      return ((1 - edge.y) / 2) * innerHeight;
    });
    return y > head! && y < foot!;
  }

  /** Advances the book and the room by `dt` seconds and draws them. */
  step(dt: number): void {
    const { study } = this.#options;
    if (this.#stillness.matches && !this.#interaction.active) {
      if (!this.#settle()) return;
    } else {
      this.book.update(dt);
    }
    this.#sounds.movePaper(this.#rustle, this.#rustleSide);
    this.#rustle = 0;
    study.controls.enabled = !this.#interaction.active;
    study.render(dt);
    this.#speak();
  }

  /**
   * For readers who ask for less motion: works through the animation unseen. False if it needs longer
   * than a frame's worth of patience, in which case the last picture simply stays up.
   */
  #settle(): boolean {
    const deadline = performance.now() + 80;
    do {
      this.book.update(1 / 60);
      const { phase, settled } = this.book.state;
      if (settled && (phase === 'open' || phase === 'closed')) return true;
    } while (performance.now() < deadline);
    return false;
  }

  /** Puts a closed book on the desk, in place of any that is there, to be opened at `initialPage`. */
  #build(initialPage: number): void {
    const { layout, cover, study, canvas, manifest } = this.#options;
    this.#interaction?.dispose();
    this.book?.dispose();
    this.#phase = 'closed';

    const dimensions = bookDimensions(manifest, this.#pageCount);
    const rasterizer = layout.rasterizer(
      this.#pageCount,
      dimensions.pageHeight / dimensions.pageWidth,
    );
    this.book = new BookObject({ dimensions, rasterizer, cover, initialPage });
    this.#lastSpread = this.book.state.spread;
    this.#side = initialPage % 2 === 1 ? 'left' : 'right';
    this.book.addEventListener('statechange', () => this.#onState());
    this.book.addEventListener('spreadchange', () => {
      if (this.book.state.phase === 'open') this.#hints.learned('turn');
      const { spread } = this.book.state;
      this.#showSide(spread > this.#lastSpread ? 'left' : 'right');
      this.#lastSpread = spread;
      this.#onSpread();
    });
    this.book.addEventListener('motion', ({ motion }) => this.#onMotion(motion));
    study.bookAnchor.add(this.book);
    study.setBookExtent({
      pageWidth: dimensions.pageWidth,
      pageHeight: dimensions.pageHeight,
      thickness: dimensions.leafCount * dimensions.leafThickness + 2 * dimensions.boardThickness,
    });
    this.#interaction = new BookInteraction(this.book, study.camera, canvas, {
      onActiveChange: (active) => active && this.#hints.withdraw(),
    });
  }

  /** What moves is heard, and stirs the dust. */
  #onMotion({ kind, phase, position, velocity }: BookMotion): void {
    const speed = velocity.length();
    const side = position.x / this.book.dimensions.pageWidth;
    if (phase === 'move') {
      this.#options.study.disturbAir(position, velocity);
      if (kind === 'page') this.#rustle = Math.max(this.#rustle, speed);
      this.#rustleSide = side;
    } else if (phase === 'land') {
      if (kind === 'page') this.#sounds.landPaper(Math.min(1, speed / 60), side);
      else this.#sounds.landCover(side);
    } else if (kind === 'cover') {
      this.#sounds.moveCover(side);
    }
  }

  #phase: BookObject['state']['phase'] = 'closed';

  #onState(): void {
    const { phase } = this.book.state;
    if (phase === this.#phase) return;
    this.#phase = phase;
    this.#lookAtBook();

    if (phase === 'opening') {
      this.#hints.learned('open');
    }
    if (phase === 'open') {
      const how = this.#singlePage ? 'Swipe to turn the page' : 'Drag a page to turn it';
      this.#hints.offer('turn', how, 900, 8000);
      this.#onSpread();
    }
    if (phase === 'closed') {
      this.#remember(null);
      this.#spokenSpread = -1;
      this.#spoken.textContent = 'The book is closed.';
    }
  }

  #onSpread(): void {
    const { spread, phase } = this.book.state;
    this.#controls.setSpread(spread);
    if (!this.#summary) return;
    const page = this.#page;
    this.#contents.setCurrent(sectionAt(this.#summary.toc, page)?.sectionId);
    if (phase !== 'closed' && phase !== 'closing') this.#remember(page);
  }

  /** Records the place, in storage and in the address bar; `null` when the book is shut. */
  #remember(page: number | null): void {
    const { pathname, search } = location;
    let hash = '';
    if (page !== null && this.#summary) {
      memory.keepPlace(this.#options.manifest.id, {
        pageIndex: page,
        pageCount: this.#summary.pageCount,
      });
      const folio = this.#folios.nameOf(page) ?? this.#folios.nameOf(page - 1);
      // Either page of the spread will do; leave a link as it was followed.
      const linked = this.#linkedPage();
      if (linked === page || (!this.#singlePage && linked === page - 1)) hash = location.hash;
      else if (folio) hash = `#page=${folio}`;
    }
    if (hash !== location.hash) history.replaceState(history.state, '', pathname + search + hash);
  }

  /** The page that `#page=37` names by its printed number. */
  #linkedPage(): number | undefined {
    const folio = new URLSearchParams(location.hash.slice(1)).get('page');
    return folio === null ? undefined : this.#folios.indexOf(folio);
  }

  #followLink(): void {
    const page = this.#linkedPage();
    if (page !== undefined && spreadOfPage(page, this.#pageCount / 2) !== this.book.state.spread)
      this.goToPage(page);
  }

  #choose(entry: TocEntry): void {
    this.#showContents(false);
    this.goToPage(entry.pageIndex);
  }

  #showContents(open: boolean): void {
    if (open === this.#contents.open || (open && !this.#summary)) return;
    this.#contents.open = open;
    this.#controls.setContentsOpen(open);
    this.#presence.hold(open);
    if (!open) this.#presence.hide();
  }

  #changeView(): void {
    if (this.#phase === 'open' || this.#phase === 'opening') {
      this.#chosenView = this.#view === 'reading' ? 'close' : 'reading';
    }
    // With the book shut there is nothing to read, and this puts the camera back where it began.
    this.#lookAtBook();
  }

  #changeLight(): void {
    this.#mood = this.#mood === 'afternoon' ? 'evening' : 'afternoon';
    memory.keep('mood', this.#mood);
    this.#options.study.setMood(this.#mood);
  }

  /** Puts the words of the open pages where a screen reader will find them. */
  #speak(): void {
    const { phase, settled, spread, leftPage, rightPage } = this.book.state;
    if (phase !== 'open' || !settled || spread === this.#spokenSpread || !this.#summary) return;
    this.#spokenSpread = spread;
    const pages = [leftPage, rightPage].filter((page) => page !== null);
    void this.#options.layout.read(pages).then((texts) => {
      if (this.#spokenSpread !== spread) return;
      this.#spoken.replaceChildren(
        ...texts.map((text, i) => {
          const folio = this.#folios.nameOf(pages[i]!);
          return element('p', {}, `${folio ? `Page ${folio}. ` : ''}${text || 'Blank page.'}`);
        }),
      );
    });
  }

  #resume(): void {
    if (this.#frame) return;
    this.#lastFrame = performance.now();
    const tick = (now: number) => {
      this.#frame = requestAnimationFrame(tick);
      const dt = Math.min(MAX_STEP, Math.max(0, (now - this.#lastFrame) / 1000));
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
