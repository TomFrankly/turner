import { spreadOfPage } from '@turner/book';
import type { TocEntry } from '@turner/core';
import {
  changeType,
  keepTypeChoices,
  memory,
  ReadingSession,
  type ReadingOptions,
  type TypeChoices,
} from '@turner/reading';
import { nextSoundMode, readSoundMode, Sounds } from '@turner/reading/sound';
import type { Mood, Study } from '@turner/scene';
import { listenForKeys, Presence, type Commands } from './input.ts';
import { Shelving } from './shelving.ts';
import { Contents } from './ui/contents.ts';
import { Controls } from './ui/controls.ts';
import { element } from './ui/dom.ts';
import { Hints } from './ui/hints.ts';
import { TypePanel } from './ui/type-panel.ts';

/** Longest step given to the simulation, s. Slower frames than this play in slow motion. */
const MAX_STEP = 0.1;

export interface ReaderOptions extends Omit<
  ReadingOptions,
  'host' | 'onLink' | 'startAt' | 'type'
> {
  canvas: HTMLCanvasElement;
  root: HTMLElement;
  study: Study;
  type: TypeChoices;
}

/** The page around one book: its address, controls and hints, and the clock. */
export class Reader {
  readonly session: ReadingSession;
  readonly study: Study;
  readonly #hints = new Hints('turner:learned');
  readonly #controls: Controls;
  readonly #contents = new Contents((entry) => this.#choose(entry));
  readonly #typePanel = new TypePanel((key, by) => this.#setType(changeType(this.#type, key, by)));
  readonly #presence: Presence;
  readonly #spoken = element('div', {
    class: 'spoken',
    role: 'region',
    'aria-live': 'polite',
    'aria-label': 'Open pages',
  });
  #type: TypeChoices;
  #mood: Mood = memory.recall<Mood>('mood') === 'evening' ? 'evening' : 'afternoon';
  readonly #sounds = new Sounds(readSoundMode(memory.recall('sound')), this.#mood);
  #lastSpread = 0;
  /** What was last read out: the pages, and the layout they belong to. */
  #spokenPages = '';
  readonly #shelving: Shelving | undefined;
  #lastFrame = 0;
  #frame = 0;

  constructor({ canvas, root, study, type, ...reading }: ReaderOptions) {
    this.study = study;
    this.#type = type;
    this.session = new ReadingSession({
      ...reading,
      type,
      host: {
        renderer: study.renderer,
        camera: study.camera,
        element: canvas,
        anchor: study.bookAnchor,
        views: study,
      },
      startAt: () => this.#linkedPage(),
      onLink: (href) => window.open(href, '_blank', 'noopener'),
    });
    const { session } = this;

    const commands: Commands = {
      next: () => this.#shelving?.takeUp() || session.advance(1),
      previous: () => session.advance(-1),
      first: () => session.goToPage(0),
      // The last recto; its verso and the endpaper lie one turn further on.
      last: () => session.goToPage(session.pageCount - 2),
      leave: () => {
        if (this.#contents.open) this.#showContents(false);
        else if (this.#typePanel.open) this.#showType(false);
        else if (session.book.state.phase === 'closed') this.#shelving?.putBack();
        else session.close();
      },
      contents: () => this.#showContents(!this.#contents.open),
      view: () => session.changeView(),
      light: () => this.#changeLight(),
      sound: () => {
        this.#sounds.mode = nextSoundMode(this.#sounds.mode);
        memory.keep('sound', this.#sounds.mode);
        this.#controls.setSound(this.#sounds.mode);
        // Chosen by key, the setting would otherwise change unseen.
        this.#presence.show(2500);
      },
      type: () => this.#showType(!this.#typePanel.open),
      larger: () => this.#setType(changeType(this.#type, 'size', 1)),
      smaller: () => this.#setType(changeType(this.#type, 'size', -1)),
    };
    this.#controls = new Controls({
      ...commands,
      seek: (leavesTurned) => session.goToPage(2 * leavesTurned),
    });
    this.#controls.setSound(this.#sounds.mode);
    this.#typePanel.setChoices(type);
    this.#presence = new Presence(root, canvas, () => session.active);
    listenForKeys(commands);
    root.append(
      this.#spoken,
      this.#hints.element,
      this.#contents.element,
      this.#typePanel.element,
      this.#controls.element,
    );

    canvas.addEventListener('pointerdown', () => {
      this.#showContents(false);
      this.#showType(false);
    });
    for (const gesture of ['pointerup', 'keydown'] as const) {
      window.addEventListener(gesture, () => this.#sounds.unlock(), { capture: true });
    }
    window.addEventListener('hashchange', () => this.#followLink());
    window.addEventListener('resize', () => {
      study.resize();
      session.resize();
    });

    this.#sounds.prepare();
    this.#sounds.listenTo(session);
    session.addEventListener('motion', ({ motion }) => {
      if (motion.phase === 'move') study.disturbAir(motion.position, motion.velocity);
    });
    session.addEventListener('layout', ({ summary, folios }) => {
      this.#controls.setLayout(summary, folios);
      this.#contents.setEntries(summary.toc);
      this.#showPlace();
    });
    session.addEventListener('phase', () => this.#onPhase());
    session.addEventListener('place', ({ page }) => this.#onPlace(page));
    session.addEventListener('hold', ({ active }) => active && this.#hints.withdraw());

    study.setMood(this.#mood, { immediate: true });
    if (reading.stage === 'air') this.#shelving = new Shelving(session, study, canvas);
    const { title, author } = session.text;
    this.#spoken.textContent = `${title}, by ${author}. The book is closed. Press the right arrow key to open it.`;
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

  /** Advances the book and the room by `dt` seconds and draws them. */
  step(dt: number): void {
    const { session } = this;
    if (!session.step(dt)) return;
    this.#sounds.frame();
    if (session.needsHost) this.study.render(dt);
    session.render();
    this.#speak();
  }

  #onPhase(): void {
    const { session } = this;
    const { phase } = session.book.state;
    if (phase === 'opening') this.#hints.learned('open');
    if (phase === 'open') {
      const how = session.singlePage ? 'Swipe to turn the page' : 'Drag a page to turn it';
      this.#hints.offer('turn', how, 900, 8000);
    }
    if (phase === 'closed') {
      this.#spokenPages = '';
      this.#spoken.textContent = 'The book is closed.';
    }
  }

  /** Follows the reader's place in the controls and the address bar; `null` when the book is shut. */
  #onPlace(page: number | null): void {
    const { session } = this;
    const { phase, spread } = session.book.state;
    if (phase === 'open' && spread !== this.#lastSpread) this.#hints.learned('turn');
    this.#showPlace();

    const { pathname, search } = location;
    const { folios } = session;
    let hash = '';
    if (page !== null) {
      const folio = folios.nameOf(page) ?? folios.nameOf(page - 1);
      // Either page of the spread will do; leave a link as it was followed.
      const linked = this.#linkedPage();
      if (linked === page || (!session.singlePage && linked === page - 1)) hash = location.hash;
      else if (folio) hash = `#page=${folio}`;
    }
    if (hash !== location.hash) history.replaceState(history.state, '', pathname + search + hash);
  }

  #showPlace(): void {
    const { session } = this;
    this.#lastSpread = session.book.state.spread;
    this.#controls.setSpread(this.#lastSpread);
    this.#contents.setCurrent(session.section?.sectionId);
  }

  /** The page that `#page=37` names by its printed number. */
  #linkedPage(): number | undefined {
    const folio = new URLSearchParams(location.hash.slice(1)).get('page');
    return folio === null ? undefined : this.session.folios.indexOf(folio);
  }

  #followLink(): void {
    const { session } = this;
    const page = this.#linkedPage();
    if (
      page !== undefined &&
      spreadOfPage(page, session.pageCount / 2) !== session.book.state.spread
    )
      session.goToPage(page);
  }

  #choose(entry: TocEntry): void {
    this.#showContents(false);
    this.session.goToPage(entry.pageIndex);
  }

  #showContents(open: boolean): void {
    if (open === this.#contents.open || (open && !this.session.summary)) return;
    if (open) this.#showType(false);
    this.#contents.open = open;
    this.#controls.setContentsOpen(open);
    this.#holdControls(open);
  }

  #showType(open: boolean): void {
    if (open === this.#typePanel.open) return;
    if (open) this.#showContents(false);
    this.#typePanel.open = open;
    this.#controls.setTypeOpen(open);
    this.#holdControls(open);
  }

  #holdControls(held: boolean): void {
    this.#presence.hold(held);
    if (!held) this.#presence.hide();
  }

  /** Any setting may be changed again before the last change has been carried out. */
  #setType(type: TypeChoices): void {
    this.#type = type;
    keepTypeChoices(type);
    this.#typePanel.setChoices(type);
    this.#typePanel.setStatus('Setting the type…');
    const done = (message: string) => {
      if (this.#type === type) this.#typePanel.setStatus(message);
    };
    this.session.setType(type).then(
      () => done(''),
      (error: unknown) => {
        console.error(error);
        done('The type could not be set this way.');
      },
    );
  }

  #changeLight(): void {
    this.#mood = this.#mood === 'afternoon' ? 'evening' : 'afternoon';
    memory.keep('mood', this.#mood);
    this.study.setMood(this.#mood);
    this.#sounds.setMood(this.#mood);
  }

  /** Puts the words of the open pages where a screen reader will find them. */
  #speak(): void {
    const { session } = this;
    const { phase, settled, spread } = session.book.state;
    if (phase !== 'open' || !settled || !session.summary) return;
    const pages = `${spread} of ${session.pageCount}`;
    if (pages === this.#spokenPages) return;
    this.#spokenPages = pages;
    void session.read().then((texts) => {
      if (this.#spokenPages !== pages) return;
      this.#spoken.replaceChildren(
        ...texts.map(({ page, text }) => {
          const folio = session.folios.nameOf(page);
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
