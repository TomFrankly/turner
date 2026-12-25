import type { ReadingStudio } from '@turner/reading';
import type { Mood, Quality } from '@turner/scene';
import type { Study } from '@turner/scene/study';
import { type Preparation, warmUp } from '@turner/scene/warm-up';
import type { WebGLRenderer } from 'three';
import { Crossing } from './crossing.ts';

export interface DeskRoomOptions {
  canvas: HTMLCanvasElement;
  renderer: WebGLRenderer;
  quality: Quality;
  mood: Mood;
}

/**
 * The study with its desk, on the renderer of the shelves. Its code is fetched at once, everything else by
 * `prepare`.
 */
export class DeskRoom {
  /** Once it can be shown without a stutter. */
  study: Study | undefined;
  readonly crossing: Crossing;
  /** It could not be had, and will not be asked for again. */
  failed = false;
  readonly #options: DeskRoomOptions;
  readonly #code = import('@turner/scene/study');
  /** Fetched, but never drawn. */
  #unseen: Study | undefined;
  #mood: Mood;
  #disposed = false;

  constructor(options: DeskRoomOptions) {
    this.#options = options;
    this.#mood = options.mood;
    this.crossing = new Crossing(options.renderer);
    this.#code.catch(() => {}); // Reported when it is needed.
  }

  /**
   * Fetches the room and has it ready to be shown. The last piece of work draws it for the first time, which spoils
   * the picture on the canvas.
   */
  *prepare(studio: ReadingStudio): Preparation {
    yield this.#fetch().catch((error: unknown) => {
      console.warn('The desk could not be brought in; books open before the shelves.', error);
      this.failed = true;
    });
    const study = this.#unseen;
    if (!study) return;
    const { renderer } = this.#options;
    yield* study.prepare();
    study.setMood(this.#mood, { immediate: true });
    study.resize();
    study.step(0);
    yield* warmUp(renderer, study.scene, study.scene, study.camera);
    yield* studio.prepareIn(study.scene, study.bookAnchor, study.camera);
    yield this.crossing.compile();
    // It may have changed since.
    study.setMood(this.#mood, { immediate: true });
    study.resize();
    study.step(0);
    study.draw(0);
    this.#unseen = undefined;
    this.study = study;
  }

  setMood(mood: Mood, options: { immediate?: boolean } = {}): void {
    this.#mood = mood;
    this.study?.setMood(mood, options);
  }

  dispose(): void {
    this.#disposed = true;
    this.crossing.dispose();
    (this.study ?? this.#unseen)?.dispose();
    this.study = this.#unseen = undefined;
  }

  async #fetch(): Promise<void> {
    const { Study } = await this.#code;
    if (this.#disposed) return;
    const { canvas, renderer, quality } = this.#options;
    const study = new Study({ canvas, renderer, quality });
    study.controls.enabled = false;
    study.controls.wheelAtDesk = false;
    try {
      await study.ready;
    } catch (error) {
      study.dispose();
      throw error;
    }
    if (this.#disposed) study.dispose();
    else this.#unseen = study;
  }
}
