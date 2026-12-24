import type { Mood, Quality } from '@turner/scene';
import type { Study } from '@turner/scene/study';
import type { WebGLRenderer } from 'three';

export interface DeskRoomOptions {
  canvas: HTMLCanvasElement;
  renderer: WebGLRenderer;
  quality: Quality;
  mood: Mood;
}

/**
 * The study with its desk, on the renderer of the shelves. Nothing of it is fetched before `prepare`, and
 * nobody has to wait for it: until there is a `study`, books are read before the shelves.
 */
export class DeskRoom {
  /** Once it can be shown without a stutter. */
  study: Study | undefined;
  /** It could not be had, and will not be asked for again. */
  failed = false;
  readonly #options: DeskRoomOptions;
  #coming: Promise<void> | undefined;
  /** Fetched, but never drawn. */
  #unseen: Study | undefined;
  #mood: Mood;
  #disposed = false;

  constructor(options: DeskRoomOptions) {
    this.#options = options;
    this.#mood = options.mood;
  }

  prepare(): void {
    this.#coming ??= this.#fetch().catch((error: unknown) => {
      console.warn('The desk could not be brought in; books open before the shelves.', error);
      this.failed = true;
    });
  }

  /**
   * Draws the room for the first time, in which all its textures and programs go to the graphics card. That
   * takes a moment, and spoils the picture on the canvas: true if it has just done so.
   */
  warmUp(): boolean {
    const study = this.#unseen;
    if (!study) return false;
    this.#unseen = undefined;
    study.setMood(this.#mood, { immediate: true });
    study.resize();
    study.step(0);
    study.draw(0);
    this.study = study;
    return true;
  }

  setMood(mood: Mood): void {
    this.#mood = mood;
    this.study?.setMood(mood);
  }

  dispose(): void {
    this.#disposed = true;
    (this.study ?? this.#unseen)?.dispose();
    this.study = this.#unseen = undefined;
  }

  async #fetch(): Promise<void> {
    const { Study } = await import('@turner/scene/study');
    if (this.#disposed) return;
    const { canvas, renderer, quality } = this.#options;
    const study = new Study({ canvas, renderer, quality });
    study.controls.enabled = false;
    study.controls.wheelAtDesk = false;
    try {
      await study.ready;
      await renderer.compileAsync(study.scene, study.camera);
    } catch (error) {
      study.dispose();
      throw error;
    }
    if (this.#disposed) study.dispose();
    else this.#unseen = study;
  }
}
