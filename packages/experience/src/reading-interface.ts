import type { TocEntry } from '@turner/core';
import {
  changeType,
  keepTypeChoices,
  type Letters,
  memory,
  ownHand,
  type ReadingSession,
  type TypeChoices,
  type TypeDefaults,
} from '@turner/reading';
import { nextSoundMode, type Sounds } from '@turner/reading/sound';
import { listenForKeys, Presence, type Commands } from './input.ts';
import { Contents } from './ui/contents.ts';
import { Controls } from './ui/controls.ts';
import { element } from './ui/dom.ts';
import type { Hints } from './ui/hints.ts';
import { TypePanel } from './ui/type-panel.ts';

export interface ReadingInterfaceOptions {
  session: ReadingSession;
  /** Holds the canvas's surroundings; controls are added to it, and it says when they show. */
  root: HTMLElement;
  canvas: HTMLElement;
  /** Whose keys are listened to: the window, for a page that is all book. */
  keys: EventTarget;
  type: TypeChoices;
  /** What the choice of typeface and paper is remembered for. Default `print`. */
  letters?: Letters;
  /** Not to be remembered as the reader's choices. */
  typeDefaults?: TypeDefaults | undefined;
  sounds: Sounds;
  hints: Hints;
  /** Escape, with no panel left to close. */
  leave(): void;
  /** Tried before the page is turned; true if there was something else to do. */
  beforeNext?: () => boolean;
  /** Changes the light, where that can be seen. */
  light?: (() => void) | undefined;
  /** Places the caret in the pages in view, where they can be written on. */
  write?: () => void;
  /** Whether that is so now. */
  writable?: () => boolean;
  /** Told of every choice of type. */
  onType?: (type: TypeChoices) => void;
}

/** Everything around an open book that is not the book: controls, contents, type, keys and spoken words. */
export class ReadingInterface {
  readonly #options: ReadingInterfaceOptions;
  readonly #controls: Controls;
  readonly #contents = new Contents((entry) => this.#choose(entry));
  readonly #typePanel = new TypePanel(
    (key, by) => this.#setType(changeType(this.#type, key, by)),
    (file) => void this.#useHand(file),
  );
  readonly #presence: Presence;
  readonly #spoken = element('div', {
    class: 'spoken',
    role: 'region',
    'aria-live': 'polite',
    'aria-label': 'Open pages',
  });
  readonly #abort = new AbortController();
  readonly #silence: () => void;
  #type: TypeChoices;
  #lastSpread = 0;
  #scrubbing = false;
  /** What was last read out: the pages, and the layout they belong to. */
  #spokenPages = '';

  constructor(options: ReadingInterfaceOptions) {
    this.#options = options;
    const { session, root, canvas, keys, sounds, hints } = options;
    const { signal } = this.#abort;
    this.#type = options.type;

    const commands: Commands = {
      next: () => options.beforeNext?.() || session.advance(1),
      previous: () => session.advance(-1),
      first: () => session.goToPage(0),
      // The last recto; its verso and the endpaper lie one turn further on.
      last: () => session.goToPage(session.pageCount - 2),
      leave: () => {
        if (this.#contents.open) this.#showContents(false);
        else if (this.#typePanel.open) this.#showType(false);
        else options.leave();
      },
      contents: () => this.#showContents(!this.#contents.open),
      view: () => session.changeView(),
      light: options.light,
      sound: () => {
        sounds.mode = nextSoundMode(sounds.mode);
        memory.keep('sound', sounds.mode);
        this.#controls.setSound(sounds.mode);
        // Chosen by key, the setting would otherwise change unseen.
        this.#presence.show(2500);
      },
      type: () => this.#showType(!this.#typePanel.open),
      write: options.write,
      larger: () => this.#setType(changeType(this.#type, 'size', 1)),
      smaller: () => this.#setType(changeType(this.#type, 'size', -1)),
    };
    this.#controls = new Controls({
      ...commands,
      seek: (page) => this.#goTo(page),
      singlePage: () => session.singlePage,
      engaged: (engaged) => {
        this.#scrubbing = engaged;
        this.#holdControls();
      },
    });
    this.#controls.yieldTo(canvas, (x, y) => session.isAtCorner(x, y), signal);
    this.#controls.setSound(sounds.mode);
    this.#typePanel.setChoices(this.#type);
    this.#presence = new Presence(root, canvas, () => session.active, signal);
    listenForKeys(keys, commands, signal);
    root.append(
      this.#spoken,
      this.#contents.element,
      this.#typePanel.element,
      this.#controls.element,
    );
    canvas.addEventListener(
      'pointerdown',
      () => {
        this.#showContents(false);
        this.#showType(false);
      },
      { signal },
    );

    this.#silence = sounds.listenTo(session);
    session.addEventListener('layout', ({ summary, folios }) => {
      this.#controls.setLayout(summary, folios);
      this.#contents.setEntries(summary.toc);
      this.#showPlace();
    });
    session.addEventListener('phase', () => this.#onPhase());
    session.addEventListener('place', () => {
      const { phase, spread } = session.book.state;
      if (phase === 'open' && spread !== this.#lastSpread) hints.learned('turn');
      this.#showPlace();
    });
    session.addEventListener('hold', ({ active }) => active && hints.withdraw());
    const { title, author } = session.text;
    this.#spoken.textContent = `${title}${author && `, by ${author}`}. The book is closed. Press the right arrow key to open it.`;
  }

  get #writable(): boolean {
    return this.#options.writable?.() === true;
  }

  /** Call after each frame that was drawn. */
  frame(): void {
    this.#options.sounds.frame();
    this.#speak();
  }

  /** Takes the controls away, as from a book that is being put back. It can still be heard. */
  withdraw(): void {
    this.#abort.abort();
    for (const { element } of [this.#contents, this.#typePanel, this.#controls]) element.remove();
    this.#spoken.remove();
  }

  dispose(): void {
    this.withdraw();
    this.#silence();
  }

  #onPhase(): void {
    const { session, hints } = this.#options;
    const { phase } = session.book.state;
    if (phase === 'opening') hints.learned('open');
    if (phase === 'open') {
      const how = () => {
        if (session.singlePage) return 'Swipe to turn the page';
        // Whether it can be written on may be known only once it has been open for a moment.
        return `Drag ${this.#writable ? 'the edge of a page' : 'a page'} to turn it`;
      };
      hints.offer('turn', how, 900, 8000);
    }
    if (phase === 'closed') {
      this.#spokenPages = '';
      this.#spoken.textContent = 'The book is closed.';
    }
  }

  #showPlace(): void {
    const { session } = this.#options;
    this.#lastSpread = session.book.state.spread;
    this.#controls.setPage(session.page);
    this.#contents.setCurrent(session.section?.sectionId);
  }

  #choose(entry: TocEntry): void {
    this.#showContents(false);
    this.#goTo(entry.pageIndex);
  }

  #goTo(page: number): void {
    this.#options.session.goToPage(page);
    // The session settles on one of the two pages only after it has announced the place.
    this.#showPlace();
  }

  #showContents(open: boolean): void {
    if (open === this.#contents.open || (open && !this.#options.session.summary)) return;
    if (open) this.#showType(false);
    this.#contents.open = open;
    this.#controls.setContentsOpen(open);
    this.#holdControls();
    if (!open) this.#presence.hide();
  }

  #showType(open: boolean): void {
    if (open === this.#typePanel.open) return;
    if (open) this.#showContents(false);
    this.#typePanel.open = open;
    this.#controls.setTypeOpen(open);
    this.#holdControls();
    if (!open) this.#presence.hide();
  }

  #holdControls(): void {
    if (this.#abort.signal.aborted) return;
    this.#presence.hold(this.#contents.open || this.#typePanel.open || this.#scrubbing);
  }

  async #useHand(file: File): Promise<void> {
    try {
      const { missing } = await ownHand.choose(file);
      if (this.#abort.signal.aborted) return;
      const remark = missing && 'What it lacks is taken from another typeface.';
      this.#setType({ ...this.#type, typeface: 'personal' }, remark);
    } catch (error) {
      this.#typePanel.setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  /** Any setting may be changed again before the last change has been carried out. */
  #setType(type: TypeChoices, remark = ''): void {
    this.#type = type;
    keepTypeChoices(type, this.#options.letters, this.#options.typeDefaults);
    this.#options.onType?.(type);
    this.#typePanel.setChoices(type);
    this.#typePanel.setStatus('Setting the type…');
    const done = (message: string) => {
      if (this.#type === type) this.#typePanel.setStatus(message);
    };
    this.#options.session.setType(type).then(
      () => done(remark),
      (error: unknown) => {
        console.error(error);
        done('The type could not be set this way.');
      },
    );
  }

  /** Puts the words of the open pages where a screen reader will find them. */
  #speak(): void {
    const { session } = this.#options;
    const { phase, settled, spread } = session.book.state;
    if (phase !== 'open' || !settled || !session.summary) return;
    const pages = `${spread} of ${session.pageCount}`;
    if (pages === this.#spokenPages) return;
    this.#spokenPages = pages;
    void session.read().then(
      (texts) => {
        if (this.#spokenPages !== pages) return;
        this.#spoken.replaceChildren(
          ...texts.map(({ page, text }) => {
            const folio = session.folios.nameOf(page);
            return element('p', {}, `${folio ? `Page ${folio}. ` : ''}${text || 'Blank page.'}`);
          }),
          ...(this.#writable ? [element('p', {}, 'Press Enter to write here.')] : []),
        );
      },
      () => {}, // The book was put away meanwhile.
    );
  }
}
