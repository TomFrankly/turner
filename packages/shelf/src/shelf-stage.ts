import { Color, NoToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { AdaptiveResolution, Pipeline, QUALITY, steadyShadows } from '@turner/scene';
import { ShelfBrowser, type ShelfBrowserOptions } from './shelf-browser.ts';
import { ShelfScene, type ShelfSceneOptions } from './shelf-scene.ts';

export interface ShelfStageOptions
  extends ShelfSceneOptions, Pick<ShelfBrowserOptions, 'onSelect'> {
  canvas: HTMLCanvasElement;
  /** Lower the resolution when frames run long. On by default. */
  adaptive?: boolean;
}

/** A library on a canvas of its own: renderer, camera, input and finishing. */
export class ShelfStage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 4, 6000);
  readonly renderer: WebGLRenderer;
  readonly shelf: ShelfScene;
  readonly browser: ShelfBrowser;
  private readonly canvas: HTMLCanvasElement;
  private readonly pipeline: Pipeline;
  private readonly resolution: AdaptiveResolution | null;
  private readonly fullPixelRatio: number;
  private lastFrame = 0;
  private stale = true;
  private drew = false;

  constructor(options: ShelfStageOptions) {
    const quality = QUALITY[options.quality ?? 'medium'];
    this.canvas = options.canvas;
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

    this.shelf = new ShelfScene(options);
    this.scene.add(this.shelf.object);
    this.browser = new ShelfBrowser({
      shelf: this.shelf,
      camera: this.camera,
      element: options.canvas,
      ...(options.onSelect ? { onSelect: options.onSelect } : {}),
    });
    this.pipeline = new Pipeline(this.renderer, this.scene, this.camera, quality);
    this.fullPixelRatio = Math.min(window.devicePixelRatio, quality.maxPixelRatio);
    this.resolution =
      options.adaptive === false
        ? null
        : new AdaptiveResolution(1, Math.min(1, 0.9 / this.fullPixelRatio), 1);
    this.resize();
  }

  get ready(): Promise<void> {
    return this.shelf.ready;
  }

  /** Matches the drawing buffer to the canvas's CSS size and the display. */
  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    this.renderer.setPixelRatio(this.fullPixelRatio * (this.resolution?.ratio ?? 1));
    this.renderer.setSize(width, height, false);
    this.pipeline.setSize(width, height);
    this.browser.resize();
    this.stale = true;
  }

  /** Advances the library by `dt` seconds, and draws a frame if anything has changed. */
  render(dt: number): void {
    const now = performance.now();
    // Frames in which nothing was drawn say nothing about what the resolution costs.
    if (this.drew && this.resolution?.sample(now - this.lastFrame)) this.resize();
    this.lastFrame = now;
    const moved = this.browser.update(dt);
    const changed = this.shelf.update(dt, this);
    this.drew = moved || changed || this.stale;
    if (!this.drew) return;
    this.stale = false;
    this.pipeline.vignette = this.shelf.mood === 'evening' ? 0.5 : 0.3;
    this.pipeline.render(dt);
  }

  dispose(): void {
    this.browser.dispose();
    this.shelf.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
  }
}
