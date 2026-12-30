import {
  AdaptiveResolution,
  passOverDarkLights,
  Pipeline,
  QUALITY,
  type Quality,
  type QualitySettings,
  steadyShadows,
} from '@turner/scene';
import { type Preparation, prepareShadows, warmUp } from '@turner/scene/warm-up';
import {
  Color,
  HalfFloatType,
  NoToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SpotLight,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import type { Floor, Furniture, FurnitureBrowser } from './furniture.ts';

/** After this the first picture is drawn whether or not all programs are there, ms. */
const COMPILING = 3000;

export interface LibraryStageOptions {
  canvas: HTMLCanvasElement;
  quality: Quality;
  furnish(floor: Floor): Furniture;
}

/**
 * The shelves, or other furniture, on a canvas that they share with the book being read. Unlike `ShelfStage` it
 * can be told to draw a frame in which nothing has moved, for something else to be laid over.
 */
export class LibraryStage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 4, 6000);
  readonly renderer: WebGLRenderer;
  readonly furniture: Furniture;
  readonly canvas: HTMLCanvasElement;
  readonly quality: QualitySettings;
  readonly #pipeline: Pipeline;
  readonly #resolution: AdaptiveResolution;
  #lastFrame = 0;
  #stale = true;
  #resting = false;
  #relaxed = false;

  constructor(options: LibraryStageOptions) {
    const quality = (this.quality = QUALITY[options.quality]);
    this.canvas = options.canvas;
    passOverDarkLights();
    steadyShadows();
    this.renderer = new WebGLRenderer({
      canvas: options.canvas,
      antialias: false,
      depth: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color(0.012, 0.011, 0.009);
    this.furniture = options.furnish({ camera: this.camera, element: options.canvas });
    this.scene.add(this.furniture.scene.object);
    this.#pipeline = new Pipeline(this.renderer, this.scene, this.camera, quality);
    const coarsest = 0.9 / Math.min(window.devicePixelRatio, quality.maxPixelRatio);
    this.#resolution = new AdaptiveResolution(1, Math.min(1, coarsest), 1);
    this.resize();
  }

  get browser(): FurnitureBrowser {
    return this.furniture.browser;
  }

  /** Matches the drawing buffer to the canvas's CSS size and the display. */
  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const { maxPixelRatio, finerBelow = 0 } = this.quality;
    const affordable = Math.max(maxPixelRatio, Math.sqrt(finerBelow / (width * height)));
    const full = Math.min(window.devicePixelRatio, affordable);
    this.renderer.setPixelRatio(full * this.#resolution.ratio);
    this.renderer.setSize(width, height, false);
    this.#pipeline.setSize(width, height);
    this.browser.resize();
    this.#stale = true;
  }

  /**
   * Lowers the resolution when frames run long. True if it has just changed.
   *
   * @param telling whether the last frame drew a picture and did little else; others say nothing about its cost
   */
  adapt(telling: boolean): boolean {
    const now = performance.now();
    const changed =
      telling && this.#lastFrame > 0 && this.#resolution.sample(now - this.#lastFrame);
    this.#lastFrame = now;
    if (changed) this.resize();
    return changed;
  }

  /** Moves the camera and the books. */
  step(dt: number): void {
    this.#resting = !this.browser.update(dt);
    if (!this.#resting) this.#stale = true;
    const { scene, desk } = this.furniture;
    const changed = [scene.update(dt, this), desk?.step(dt)].includes(true);
    if (!changed) return;
    // Folders are put on it and taken from it.
    desk?.redrawShadows();
    this.#stale = true;
  }

  /** Whether the reader is looking at one place, though dust may be drifting there. */
  get resting(): boolean {
    return this.#resting;
  }

  /**
   * Has the next frame draw the shadows again. They are drawn before the lights of a frame are counted, and the
   * programs for them depend on the number: those of the first frame would serve no other.
   */
  redrawShadows(): void {
    this.scene.traverse((object) => {
      if (object instanceof SpotLight) object.shadow.needsUpdate = true;
    });
    this.#stale = true;
  }

  /** Has the programs made that shadows on the shelves have not needed so far. */
  prepareShadows(): Preparation {
    return prepareShadows(this.renderer, this.scene, this.camera);
  }

  /** Has the desk, if there is one, known to the graphics card before anyone looks down at it. */
  *prepareDesk(): Preparation {
    const { desk } = this.furniture;
    if (!desk) return;
    yield* warmUp(this.renderer, desk, this.scene, this.camera);
    // Those that were due meanwhile were drawn of single things.
    this.redrawShadows();
  }

  /**
   * Has the programs for the shelves made, as many at a time as the driver can manage. The first picture would
   * otherwise wait for one after another.
   */
  async compile(): Promise<void> {
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    const compiled = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(before);
    target.dispose();
    // It never says so if the context is lost meanwhile.
    await Promise.race([compiled, new Promise((resolve) => setTimeout(resolve, COMPILING))]);
  }

  /**
   * Draws the shelves if they have changed, or in any case with `anew`. True if it did.
   *
   * @param atDesk 1 for a reader who sits at the desk in the same room, 0 for one before the shelves
   */
  render(dt: number, anew = false, atDesk = 0): boolean {
    if (!this.#stale && !anew) return false;
    this.#stale = this.#relaxed = false;
    this.furniture.desk?.light(this.scene, atDesk);
    this.#pipeline.vignette = this.furniture.scene.mood === 'evening' ? 0.5 : 0.3;
    this.#pipeline.render(dt);
    this.furniture.desk?.unlight();
    return true;
  }

  /** Nobody will see the shelves for a while: gives back what drawing them takes. The next `render` has it again. */
  relax(): void {
    if (this.#relaxed) return;
    this.#relaxed = true;
    this.#pipeline.relax();
  }

  /** The canvas shows something else now. */
  invalidate(): void {
    this.#stale = true;
    this.#lastFrame = 0;
  }

  dispose(): void {
    this.browser.dispose();
    this.furniture.scene.dispose();
    this.furniture.desk?.dispose();
    this.#pipeline.dispose();
    this.renderer.dispose();
    // Browsers allow only so many, and are slow to notice that one has been given up.
    this.renderer.forceContextLoss();
  }
}
