import { AdaptiveResolution, Pipeline, QUALITY, steadyShadows } from '@turner/scene';
import { Color, NoToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { CabinetBrowser, type CabinetBrowserOptions } from './cabinet-browser.ts';
import { CabinetScene } from './cabinet-scene.ts';
import type { CabinetSceneOptions } from './types.ts';

export interface CabinetStageOptions
  extends CabinetSceneOptions, Pick<CabinetBrowserOptions, 'onSelect'> {
  canvas: HTMLCanvasElement;
  /** Lower the resolution when frames run long. On by default. */
  adaptive?: boolean;
}

/** Filing cabinets on a canvas of their own: renderer, camera, input and finishing. */
export class CabinetStage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 4, 6000);
  readonly renderer: WebGLRenderer;
  readonly cabinet: CabinetScene;
  readonly browser: CabinetBrowser;
  private readonly canvas: HTMLCanvasElement;
  private readonly pipeline: Pipeline;
  private readonly resolution: AdaptiveResolution | null;
  private readonly fullPixelRatio: number;
  private lastFrame = 0;
  private stale = true;
  private drew = false;

  constructor(options: CabinetStageOptions) {
    const quality = QUALITY[options.quality ?? 'medium'];
    const { canvas, onSelect, adaptive, ...rest } = options;
    this.canvas = canvas;
    steadyShadows();
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      depth: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color(0.012, 0.011, 0.009);

    const viewport = { width: canvas.clientWidth || 960, height: canvas.clientHeight || 600 };
    this.cabinet = new CabinetScene({ viewport, ...rest });
    this.scene.add(this.cabinet.object);
    this.browser = new CabinetBrowser({
      cabinet: this.cabinet,
      camera: this.camera,
      element: canvas,
      ...(onSelect && { onSelect }),
    });
    this.pipeline = new Pipeline(this.renderer, this.scene, this.camera, quality);
    this.fullPixelRatio = Math.min(window.devicePixelRatio, quality.maxPixelRatio);
    this.resolution =
      adaptive === false
        ? null
        : new AdaptiveResolution(1, Math.min(1, 0.9 / this.fullPixelRatio), 1);
    this.resize();
  }

  get ready(): Promise<void> {
    return this.cabinet.ready;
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

  /** Advances everything by `dt` seconds, and draws a frame if anything has changed. */
  render(dt: number): void {
    const now = performance.now();
    // Frames in which nothing was drawn say nothing about what the resolution costs.
    if (this.drew && this.resolution?.sample(now - this.lastFrame)) this.resize();
    this.lastFrame = now;
    const moved = this.browser.update(dt);
    const changed = this.cabinet.update(dt, this);
    this.drew = moved || changed || this.stale;
    if (!this.drew) return;
    this.stale = false;
    this.pipeline.vignette = this.cabinet.mood === 'evening' ? 0.5 : 0.3;
    this.pipeline.render(dt);
  }

  dispose(): void {
    this.browser.dispose();
    this.cabinet.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
  }
}
