import { BookInteraction, BookObject, spreadOfPage, type BookMotion } from '@octavo/book';
import type { CoverArt, TocEntry } from '@octavo/core';
import type { Mood, Study } from '@octavo/scene';
import { bookDimensions } from './dimensions.ts';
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
  readonly #spoken = element('div', { class: 'spoken', role: 'region', 'aria-live': 'polite', 'aria-label': 'Open pages' });
  readonly #stillness = matchMedia('(prefers-reduced-motion: reduce)');
  #interaction!: BookInteraction;
  #summary: LayoutSummary | undefined;
  #folios = new Folios([]);
  #mood: Mood = memory.recall<Mood>('mood') === 'evening' ? 'evening' : 'afternoon';
  #view: 'reading' | 'close' = 'reading';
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
      next: () => this.book.next(),
      previous: () => this.book.previous(),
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
    this.#controls = new Controls({ ...commands, seek: (leavesTurned) => this.goToPage(2 * leavesTurned) });
    this.#controls.setSound(this.#sounds.on);
    this.#presence = new Presence(root, canvas, () => this.#interaction.active);
    listenForKeys(commands);
    root.append(this.#spoken, this.#hints.element, this.#contents.element, this.#controls.element);

    canvas.addEventListener('pointerdown', () => this.#showContents(false));
    for (const gesture of ['pointerup', 'keydown'] as const) {
      window.addEventListener(gesture, () => this.#sounds.unlock(), { capture: true });
    }
    window.addEventListener('hashchange', () => this.#followLink());
    window.addEventListener('resize', () => study.resize());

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
    const rasterizer = layout.rasterizer(this.#pageCount, dimensions.pageHeight / dimensions.pageWidth);
    this.book = new BookObject({ dimensions, rasterizer, cover, initialPage });
    this.book.addEventListener('statechange', () => this.#onState());
    this.book.addEventListener('spreadchange', () => {
      if (this.book.state.phase === 'open') this.#hints.learned('turn');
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
    const { study } = this.#options;
    const reading = phase === 'opening' || phase === 'open';
    study.setView(reading ? this.#view : 'desk');

    if (phase === 'opening') {
      this.#hints.learned('open');
    }
    if (phase === 'open') {
      this.#hints.offer('turn', 'Drag a page to turn it', 900, 8000);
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
    const page = Math.min(2 * spread, this.#summary.pageCount - 1);
    this.#contents.setCurrent(sectionAt(this.#summary.toc, page)?.sectionId);
    if (phase !== 'closed' && phase !== 'closing') this.#remember(page);
  }

  /** Records the place, in storage and in the address bar; `null` when the book is shut. */
  #remember(page: number | null): void {
    const { pathname, search } = location;
    let hash = '';
    if (page !== null && this.#summary) {
      memory.keepPlace(this.#options.manifest.id, { pageIndex: page, pageCount: this.#summary.pageCount });
      const folio = this.#folios.nameOf(page) ?? this.#folios.nameOf(page - 1);
      // Either page of the spread will do; leave a link as it was followed.
      const linked = this.#linkedPage();
      if (linked === page || linked === page - 1) hash = location.hash;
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
    if (page !== undefined && spreadOfPage(page, this.#pageCount / 2) !== this.book.state.spread) this.goToPage(page);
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
    const { study } = this.#options;
    if (this.#phase === 'open' || this.#phase === 'opening') {
      this.#view = this.#view === 'reading' ? 'close' : 'reading';
      study.setView(this.#view);
    } else {
      // Nothing to read; put the camera back where it began.
      study.setView('desk');
    }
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
