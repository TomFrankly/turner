import { spreadOfPage } from '@turner/book';
import { Hints, ReadingInterface } from '@turner/experience/reading';
import { memory, ReadingSession, type ReadingOptions, type TypeChoices } from '@turner/reading';
import { readSoundMode, Sounds } from '@turner/reading/sound';
import type { Mood, Study } from '@turner/scene';
import { Shelving } from './shelving.ts';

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
  readonly #interface: ReadingInterface;
  #mood: Mood = memory.recall<Mood>('mood') === 'evening' ? 'evening' : 'afternoon';
  readonly #sounds = new Sounds(readSoundMode(memory.recall('sound')), this.#mood);
  readonly #shelving: Shelving | undefined;
  #lastFrame = 0;
  #frame = 0;

  constructor({ canvas, root, study, type, ...reading }: ReaderOptions) {
    this.study = study;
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

    this.#interface = new ReadingInterface({
      session,
      root,
      canvas,
      keys: window,
      type,
      sounds: this.#sounds,
      hints: this.#hints,
      beforeNext: () => this.#shelving?.takeUp() ?? false,
      leave: () => {
        if (session.book.state.phase === 'closed') this.#shelving?.putBack();
        else session.close();
      },
      light: () => this.#changeLight(),
    });
    root.append(this.#hints.element);

    for (const gesture of ['pointerup', 'keydown'] as const) {
      window.addEventListener(gesture, () => this.#sounds.unlock(), { capture: true });
    }
    window.addEventListener('hashchange', () => this.#followLink());
    window.addEventListener('resize', () => {
      study.resize();
      session.resize();
    });

    this.#sounds.prepare();
    session.addEventListener('motion', ({ motion }) => {
      if (motion.phase === 'move') study.disturbAir(motion.position, motion.velocity);
    });
    session.addEventListener('place', ({ page }) => this.#onPlace(page));

    study.setMood(this.#mood, { immediate: true });
    if (reading.stage === 'air') this.#shelving = new Shelving(session, study, canvas);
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
    if (session.needsHost) this.study.render(dt);
    session.render();
    this.#interface.frame();
  }

  /** Follows the reader's place in the address bar; `null` when the book is shut. */
  #onPlace(page: number | null): void {
    const { session } = this;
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

  #changeLight(): void {
    this.#mood = this.#mood === 'afternoon' ? 'evening' : 'afternoon';
    memory.keep('mood', this.#mood);
    this.study.setMood(this.#mood);
    this.#sounds.setMood(this.#mood);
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
