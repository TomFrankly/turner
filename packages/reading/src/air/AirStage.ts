import {
  type BookExtent,
  CameraRig,
  type PageSide,
  Spring,
  StudyControls,
  type StudyView,
} from '@turner/scene/rig';
import { Color, Group, MathUtils, Matrix4, PerspectiveCamera } from 'three';
import {
  ContactShadow,
  DISSOLVE,
  type ReadingHost,
  type ReadingStage,
  type StageCue,
  type Views,
} from '../stage.ts';
import { Compositor } from './compositor.ts';
import { frameInAir } from './framing.ts';
import { AirScene } from './light.ts';

/** How far a closed book drifts up and down, cm, and how it turns as it does, radians. */
const DRIFT = 0.32;
const NOD = 0.011;
/** Movements smaller than this, cm and radians, are a small part of a pixel. */
const UNSEEN = 5e-5;

/**
 * The air in front of the reader. The book has a small scene of its own, with its own light, and is laid
 * over the host's picture; so it looks the same before any host, and costs the host nothing.
 *
 * That scene is the same imagined desk at y = 0 that the page physics knows, seen by the same kind of eye
 * as in the study. The eye coincides with the host's camera: what the host has at a given place before
 * its camera is found at the same place before this one.
 */
export class AirStage implements ReadingStage {
  readonly camera = new PerspectiveCamera(30, 1, 1, 1000);
  readonly anchor = new Group();
  readonly views: Views;
  readonly solid = false;
  readonly cradle = MathUtils.degToRad(5);

  readonly #host: ReadingHost;
  readonly #rig: CameraRig;
  readonly #controls: StudyControls;
  readonly #scene: AirScene;
  readonly #ownsScene: boolean;
  readonly #shadow = new ContactShadow();
  readonly #compositor: Compositor;
  readonly #stillness = matchMedia('(prefers-reduced-motion: reduce)');
  /** 1 while the closed book hovers, 0 while someone reads. */
  readonly #hover = new Spring(1);
  #time = 0;
  #presence = 1;
  #opacity = 1;
  /** The eye, seen from the book, in the picture on the canvas. */
  readonly #drawn = new Matrix4();
  readonly #eye = new Matrix4();
  #drawnFov = 0;

  /** @param scene one that is there already; it is not disposed of */
  constructor(host: ReadingHost, scene?: AirScene, samples?: number) {
    this.#host = host;
    this.#rig = new CameraRig(this.camera, frameInAir);
    this.#controls = new StudyControls(this.#rig, host.element);
    this.#controls.wheelAtDesk = false;
    const rig = this.#rig;
    this.views = {
      get view() {
        return rig.view;
      },
      setView: (view: StudyView, options: { immediate?: boolean; side?: PageSide } = {}) => {
        if (options.side) rig.side = options.side;
        rig.setView(view, options.immediate ?? false);
      },
      setBookExtent: (extent: BookExtent) => {
        rig.book = extent;
        rig.reframe();
      },
      controls: this.#controls,
    };

    this.#ownsScene = !scene;
    this.#scene = scene ?? new AirScene();
    if (!scene) for (const _ of this.#scene.prepare(host.renderer));
    this.#shadow.position.y = -7;
    this.#scene.add(this.anchor, this.#shadow);
    this.#compositor = new Compositor(host.renderer, { samples });
    this.resize();
    rig.setView('desk', true);
  }

  get needsHost(): boolean {
    return !this.#compositor.kept;
  }

  get still(): boolean {
    if (this.needsHost || this.#presence < 1 || this.camera.fov !== this.#drawnFov) return false;
    const [now, then] = [this.#lookAt().elements, this.#drawn.elements];
    // The last column is the place, in cm at arm's length; the others are directions.
    return now.every((n, i) => Math.abs(n - then[i]!) < (i < 12 ? UNSEEN : UNSEEN * 50));
  }

  fromWorld(out: Matrix4): Matrix4 {
    const { camera } = this.#host;
    camera.updateWorldMatrix(true, false);
    this.camera.updateMatrixWorld();
    this.anchor.updateMatrixWorld();
    return out
      .copy(camera.matrixWorld)
      .multiply(scratch.copy(this.camera.matrixWorld).invert())
      .multiply(this.anchor.matrixWorld)
      .invert();
  }

  arrive(): void {
    this.#rig.settle();
  }

  leave(): void {
    this.#compositor.release();
  }

  step(dt: number, { presence, distance, openness, extent }: StageCue): void {
    this.#time += dt;
    this.#presence = presence;
    this.#opacity = this.#host.standIn ? MathUtils.smoothstep(distance, 0, DISSOLVE) : 1;
    if (presence < 1) this.#compositor.release();
    const still = this.#stillness.matches;
    this.#rig.still = still;
    // Nobody sees the head sway behind a book that lies open; without it an idle picture need not be drawn.
    this.#rig.hushed = openness === 1;
    this.#rig.update(dt);

    // On the shelf the book is seen exactly as the host sees it, whose lens is wider; that one does not
    // suit a page held close, so on the way here it is exchanged for the reader's own.
    const near = MathUtils.smootherstep(presence, 0, 1);
    if (near < 1) {
      this.camera.fov = MathUtils.lerp(this.#host.camera.fov, this.camera.fov, near);
      this.camera.updateProjectionMatrix();
    }

    this.#hover.goal = openness === 0 && presence === 1 ? 1 : 0;
    const float = still ? 0 : this.#hover.step(dt, 3);
    const t = this.#time;
    this.anchor.position.y = float * DRIFT * Math.sin(t * 1.25);
    this.anchor.rotation.x = float * NOD * Math.sin(t * 0.83 + 0.6);
    this.anchor.rotation.z = float * NOD * Math.sin(t * 0.61);

    const away = near < 1 ? this.#host.lightAway?.() : undefined;
    this.#scene.light.level = MathUtils.lerp(0.45 * (away?.level ?? 1), 1, near);
    this.#scene.environmentIntensity = MathUtils.lerp(0.6 * (away?.level ?? 1), 1, near);
    this.#scene.light.tint(away?.color ?? DAY, 1 - near);
    // Behind the book, not under it: a hint that there is something back there to float before.
    this.#shadow.set(
      extent.pageWidth * (1 + openness),
      extent.pageHeight,
      7 + this.anchor.position.y,
      0.42 * near,
    );
  }

  render(): void {
    this.#drawn.copy(this.#lookAt());
    this.#drawnFov = this.camera.fov;
    this.#compositor.render(this.#scene, this.camera, {
      veil: MathUtils.smoothstep(this.#presence, 0, 0.9),
      opacity: this.#opacity,
    });
  }

  #lookAt(): Matrix4 {
    this.anchor.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    return this.#eye.copy(this.anchor.matrixWorld).invert().multiply(this.camera.matrixWorld);
  }

  resize(): void {
    // A canvas is cleared when its size changes, so the host has to draw again.
    this.#compositor?.release();
    const { element } = this.#host;
    const aspect = Math.max(1, element.clientWidth) / Math.max(1, element.clientHeight);
    if (aspect === this.camera.aspect) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.#rig.reframe(true);
  }

  dispose(): void {
    // The renderer remembers what it drew last, and with it the book, its covers and its pages.
    this.#host.renderer.renderLists.dispose();
    this.#controls.dispose();
    this.#compositor.dispose();
    this.#scene.remove(this.anchor, this.#shadow);
    if (this.#ownsScene) this.#scene.dispose();
    this.#shadow.geometry.dispose();
    this.#shadow.material.dispose();
  }
}

const DAY = new Color(1, 1, 1);
const scratch = new Matrix4();
