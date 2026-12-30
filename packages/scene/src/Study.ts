import {
  Color,
  Group,
  HemisphereLight,
  MathUtils,
  NoToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SpotLight,
  type Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { AdaptiveResolution } from './AdaptiveResolution.ts';
import { Air } from './Air.ts';
import { type CameraPose, CameraRig } from './CameraRig.ts';
import { Desk } from './Desk.ts';
import { Dust } from './Dust.ts';
import type { BookExtent, PageSide, StudyView } from './framing.ts';
import { Haze } from './Haze.ts';
import { CANDLE } from './layout.ts';
import { Pipeline } from './Pipeline.ts';
import { Props } from './Props.ts';
import { type Quality, QUALITY } from './quality.ts';
import { Room } from './Room.ts';
import { Spring } from './spring.ts';
import { steadyShadows } from './steady-shadows.ts';
import { StudyControls } from './StudyControls.ts';
import { Sun } from './Sun.ts';
import type { Preparation } from './warm-up.ts';

export type Mood = 'afternoon' | 'evening';

export interface StudyOptions {
  canvas: HTMLCanvasElement;
  /**
   * Draws on a renderer that others use too. Its size and resolution are then their business: tell the study
   * of changes with `resize`. By default the study has a renderer of its own.
   */
  renderer?: WebGLRenderer;
  /** 'medium' by default, which suits a laptop. */
  quality?: Quality;
  /** Lower the resolution when frames run long. On by default. */
  adaptive?: boolean;
  /** Extent of the book, which the views are framed around. See `setBookExtent`. */
  book?: BookExtent;
}

/**
 * Light levels. Radiance is relative to display white, so a white page facing a light of
 * intensity pi shows as 1. In the afternoon a page in the sun lands near 0.9 and one in shade near
 * 0.35, which keeps ink readable in both.
 */
const LEVELS = {
  afternoon: {
    sun: 4.7,
    readingSun: 4.05,
    sunColor: new Color(1, 0.87, 0.68),
    readingSunColor: new Color(1, 0.915, 0.79),
    sky: new Color(3.75, 3.75, 3.95),
    ambient: new Color(0.2, 0.18, 0.15),
    environment: 1,
    bounce: 0.35,
    candle: 0,
    vignette: 0.42,
  },
  evening: {
    sun: 0.16,
    sunColor: new Color(0.5, 0.66, 1),
    sky: new Color(0.1, 0.15, 0.27),
    ambient: new Color(0.03, 0.022, 0.018),
    environment: 0.13,
    bounce: 0.5,
    candle: 11500,
    vignette: 0.6,
  },
};

/** Adaptive resolution stops here: below it, body text in the reading view breaks up. */
const MIN_PIXEL_RATIO = 0.8;

/** Tint of light scattered by dust: the low sun looks more golden in the air than on paper. */
const AIRLIGHT = new Color(1, 0.84, 0.6);

/** The room, the desk, its light and its dust, and the reader's eye. Desk top at y = 0; units cm. */
export class Study {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(40, 1, 2, 700);
  readonly bookAnchor = new Group();
  readonly renderer: WebGLRenderer;
  readonly controls: StudyControls;
  /** Resolves once textures and objects have loaded; the room can be rendered before that. */
  readonly ready: Promise<void>;

  private readonly canvas: HTMLCanvasElement;
  private readonly shared: boolean;
  private readonly rig: CameraRig;
  private readonly air = new Air();
  private readonly room = new Room();
  private readonly desk = new Desk();
  private readonly props = new Props();
  private readonly sun: Sun;
  private readonly candle: SpotLight;
  private readonly bounce = new HemisphereLight(
    new Color(1, 0.93, 0.84),
    new Color(0.75, 0.42, 0.22),
    0,
  );
  private readonly dust: Dust;
  private readonly haze: Haze;
  private readonly pipeline: Pipeline;
  private environment: WebGLRenderTarget | undefined;
  private readonly resolution: AdaptiveResolution | null;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  /** 0 in the afternoon, 1 in the evening. */
  private readonly dusk = new Spring(0);
  /** 0 in the desk view, 1 when reading: haze, motes and vignette then make way for the text. */
  private readonly clarity = new Spring(0);
  private time = 0;
  private lastFrame = 0;
  private readonly maxPixelRatio: number;

  constructor(options: StudyOptions) {
    const quality = QUALITY[options.quality ?? 'medium'];
    this.canvas = options.canvas;
    this.maxPixelRatio = quality.maxPixelRatio;

    this.shared = options.renderer !== undefined;
    steadyShadows();
    const renderer = options.renderer ?? createRenderer(options.canvas);
    this.renderer = renderer;

    this.rig = new CameraRig(this.camera);
    if (options.book) this.rig.book = options.book;
    this.controls = new StudyControls(this.rig, options.canvas);

    this.sun = new Sun(quality);
    this.candle = createCandleLight();
    this.dust = new Dust(quality.motes, this.sun.patternTexture, this.sun.matrix);
    this.haze = new Haze(quality.hazeSteps, this.sun.patternTexture, this.sun.matrix);
    this.scene.background = new Color(0.01, 0.009, 0.008);
    this.scene.add(
      this.room,
      this.desk,
      this.props,
      this.bookAnchor,
      this.bounce,
      this.candle,
      this.candle.target,
      this.dust,
      this.haze,
    );
    this.sun.addTo(this.scene);

    this.applyMood();
    this.pipeline = new Pipeline(renderer, this.scene, this.camera, quality);
    this.resolution =
      options.adaptive === false || this.shared
        ? null
        : new AdaptiveResolution(1, Math.min(1, MIN_PIXEL_RATIO / this.fullPixelRatio), 1);

    this.reducedMotion.addEventListener('change', this.onMotionPreference);
    this.onMotionPreference();
    this.resize();
    this.setView('desk', { immediate: true });
    this.ready = Promise.all([
      this.desk.load(this.shared ? undefined : renderer),
      this.props.load(),
    ]).then(() => undefined);
    // Alone on its canvas it has nobody to keep waiting.
    if (!this.shared) for (const _ of this.prepare());
  }

  /** With a renderer that is shared this has to be done before the first drawing, and before the evening comes. */
  *prepare(): Preparation {
    const painter = this.sun.compile(this.renderer);
    // The room is lit for the afternoon when its reflections are captured; the evening dims them.
    this.environment = yield* this.room.bakeEnvironment(this.renderer);
    this.scene.environment = this.environment.texture;
    yield painter;
  }

  private get fullPixelRatio(): number {
    return Math.min(window.devicePixelRatio, this.maxPixelRatio);
  }

  get view(): StudyView {
    return this.rig.view;
  }

  /** `side` picks the page that the close view shows in a frame too narrow for two. */
  setView(view: StudyView, options: { immediate?: boolean; side?: PageSide } = {}): void {
    if (options.side) this.rig.side = options.side;
    this.rig.setView(view, options.immediate ?? false);
    this.clarity.goal = view === 'desk' ? 0 : 1;
    if (options.immediate || this.rig.still) this.clarity.snap();
  }

  /** Takes over from another camera: starts exactly at its pose and travels to the current view. */
  arriveFrom(pose: CameraPose, seconds: number): void {
    this.rig.arriveFrom(pose, seconds);
  }

  /** Travels to another camera's pose, and stays there until `arriveFrom` is called again. */
  leaveTo(pose: CameraPose, seconds: number): void {
    this.rig.leaveTo(pose, seconds);
  }

  /** Reframes the views around a book of another size. */
  setBookExtent(book: BookExtent): void {
    this.rig.book = book;
    this.rig.reframe();
  }

  setMood(mood: Mood, options: { immediate?: boolean } = {}): void {
    this.dusk.goal = mood === 'evening' ? 1 : 0;
    if (options.immediate || this.rig.still) this.dusk.snap();
  }

  /** Nudges nearby dust, for instance when a page turns. World cm and cm/s. */
  disturbAir(position: Vector3, velocity: Vector3): void {
    this.air.disturb(position, velocity);
  }

  /** Matches the drawing buffer to the canvas's CSS size and the display. */
  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    if (!this.shared) {
      this.renderer.setPixelRatio(this.fullPixelRatio * (this.resolution?.ratio ?? 1));
      this.renderer.setSize(width, height, false);
    }
    this.pipeline.setSize(width, height);
    const aspect = width / height;
    if (aspect === this.camera.aspect) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.rig.reframe(true);
  }

  /** Advances the room by `dt` seconds and draws a frame. */
  render(dt: number): void {
    const now = performance.now();
    // A change of resolution costs a long frame, which would show under a page in the hand.
    const busy = !this.controls.enabled;
    if (this.lastFrame && !busy && this.resolution?.sample(now - this.lastFrame)) this.resize();
    this.lastFrame = now;
    this.step(dt);
    this.draw(dt);
  }

  /** Advances the room, and moves the camera; it may be put elsewhere before `draw`. */
  step(dt: number): void {
    const step = Math.min(dt, 0.1);
    this.time += step;
    this.rig.intent = !this.controls.enabled;
    this.rig.update(step);
    this.dusk.step(step, 1.8);
    this.clarity.step(step, 3);
    this.applyMood();

    this.air.step(step);
    if (!this.rig.still || this.air.stirred) this.dust.step(step, this.air);
  }

  draw(dt: number): void {
    this.haze.follow(this.camera);
    const { focus, focalPixels, eye, time } = this.dust.material.uniforms;
    focus!.value = this.rig.focusDistance;
    focalPixels!.value =
      this.renderer.domElement.height / 2 / Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    eye!.value.copy(this.camera.position);
    time!.value = this.time;

    this.sun.paint(this.renderer, this.rig.still ? 0 : this.time);
    this.pipeline.render(Math.min(dt, 0.1));
  }

  dispose(): void {
    this.reducedMotion.removeEventListener('change', this.onMotionPreference);
    this.controls.dispose();
    this.pipeline.dispose();
    this.environment?.dispose();
    this.sun.dispose();
    this.candle.dispose();
    this.room.dispose();
    this.desk.dispose();
    this.props.dispose();
    this.dust.dispose();
    this.haze.dispose();
    if (!this.shared) this.renderer.dispose();
  }

  private applyMood(): void {
    const { afternoon: a, evening: b } = LEVELS;
    const dusk = MathUtils.clamp(this.dusk.value, 0, 1);
    const clarity = this.clarity.value;
    const mix = (from: number, to: number) => MathUtils.lerp(from, to, dusk);

    const sun = this.sun.light;
    // The desk may be golden; paper should look like paper.
    sun.color.lerpColors(a.sunColor, a.readingSunColor, clarity).lerp(b.sunColor, dusk);
    sun.intensity = mix(MathUtils.lerp(a.sun, a.readingSun, clarity), b.sun);
    this.room.uniforms.sky.value.lerpColors(a.sky, b.sky, dusk);
    this.room.uniforms.ambient.value.lerpColors(a.ambient, b.ambient, dusk);
    this.scene.environmentIntensity = mix(a.environment, b.environment) * (1 + 0.35 * clarity);
    this.bounce.intensity = mix(a.bounce, b.bounce);

    // The candle is lit partway through dusk. Two slow beats and a quick one make its flicker.
    const lit = MathUtils.smoothstep(dusk, 0.35, 0.85);
    const t = this.rig.still ? 0 : this.time;
    const flicker =
      1 + 0.025 * Math.sin(t * 2.3) + 0.02 * Math.sin(t * 5.1 + 1) + 0.012 * Math.sin(t * 13.7);
    this.candle.intensity = b.candle * lit * flicker;
    this.candle.shadow.autoUpdate = lit > 0;
    const flame = this.props.flame;
    flame.visible = lit > 0;
    flame.material.uniforms.level!.value = lit * (0.96 + 0.5 * (flicker - 1));
    flame.material.uniforms.sway!.value = 0.35 * Math.sin(t * 1.7) + 0.2 * Math.sin(t * 4.3);
    this.room.uniforms.candle.value.set(
      CANDLE.x,
      CANDLE.wickY + 2,
      CANDLE.z,
      this.candle.intensity,
    );

    // Seen from overhead the motes are lit from the side and scatter less toward the eye; the extra
    // light keeps them visible over the desk, and against a white page they vanish regardless.
    const dust = this.dust.material.uniforms;
    dust
      .sunColor!.value.copy(sun.color)
      .multiply(AIRLIGHT)
      .multiplyScalar(sun.intensity * MathUtils.lerp(1, 1.7, clarity));
    // Stopped down for reading: small sharp specks, no pale discs drifting across the text.
    dust.aperture!.value = MathUtils.lerp(0.22, 0.07, clarity);
    dust.candle!.value.set(
      CANDLE.x,
      CANDLE.wickY + 2,
      CANDLE.z,
      this.candle.intensity * MathUtils.lerp(0.3, 0.14, clarity),
    );
    this.haze.material.uniforms
      .sunColor!.value.copy(sun.color)
      .multiply(AIRLIGHT)
      .multiplyScalar(sun.intensity * MathUtils.lerp(1, 0.3, clarity));
    if (this.pipeline) this.pipeline.vignette = mix(a.vignette, b.vignette) * (1 - 0.6 * clarity);
  }

  private readonly onMotionPreference = (): void => {
    this.rig.still = this.reducedMotion.matches;
    if (this.rig.still) this.rig.settle();
  };
}

function createRenderer(canvas: HTMLCanvasElement): WebGLRenderer {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false,
    depth: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  return renderer;
}

/** Always in the scene, dark by day: adding or removing a light would recompile every material. */
function createCandleLight(): SpotLight {
  const light = new SpotLight(new Color(1, 0.67, 0.38), 0, 0, 0.98, 0.7, 2);
  light.position.set(CANDLE.x, CANDLE.wickY + 2, CANDLE.z);
  light.target.position.set(0, 0, 0);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.camera.near = 10;
  light.shadow.camera.far = 160;
  light.shadow.bias = -0.0014;
  light.shadow.normalBias = 0.02;
  light.shadow.radius = 3;
  return light;
}
