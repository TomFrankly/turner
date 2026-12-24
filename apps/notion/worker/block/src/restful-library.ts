import { LibraryExperience, type LibraryExperienceOptions } from '@turner/experience';

/** How long after the last sign of the reader an open book is taken to be read, ms. */
const PATIENCE = 2000;
/** Time between frames then, ms: short enough for a page that is still being drawn to appear soon. */
const NAP = 400;

/**
 * A library that hardly draws while someone reads. The shelves are drawn only when something on them moves, but an open
 * book is drawn in every frame, which for a block on a page that is left open would never end.
 */
export class RestfulLibrary extends LibraryExperience {
  readonly #abort = new AbortController();
  #stirred = 0;
  #drawn = 0;

  constructor(host: HTMLElement, options: LibraryExperienceOptions) {
    super(host, options);
    const stir = () => (this.#stirred = performance.now());
    const listening = { capture: true, passive: true, signal: this.#abort.signal };
    for (const type of ['pointermove', 'pointerdown', 'pointerup', 'keydown', 'wheel'] as const)
      host.addEventListener(type, stir, listening);
    window.addEventListener('resize', stir, listening);
    this.addEventListener('take', stir);
    this.addEventListener('place', stir);
  }

  override step(dt: number): void {
    const now = performance.now();
    if (this.#isResting(now) && now - this.#drawn < NAP) return;
    this.#drawn = now;
    super.step(dt);
  }

  override dispose(): void {
    this.#abort.abort();
    super.dispose();
  }

  #isResting(now: number): boolean {
    const { session } = this;
    if (!session || now - this.#stirred < PATIENCE) return false;
    const { phase, settled } = session.book.state;
    // A closed book floats.
    return phase === 'open' && settled && !session.travelling && !session.active;
  }
}
