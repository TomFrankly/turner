import type { Views } from '@turner/reading';
import {
  type BookExtent,
  type CameraPose,
  CameraRig,
  fitRect,
  frameView,
  type Framing,
  type PageSide,
  StudyControls,
  type StudyView,
} from '@turner/scene/rig';
import { Euler, MathUtils, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { LibraryStage } from './library-stage.ts';
import type { WritingDesk } from './writing-desk.ts';

/** The cabinet goes on moving for so long after the reader has sat down, s: drawers and notebooks find their places. */
const AFTER = 0.8;
/** Movements smaller than this, cm and radians, are a small part of a pixel. */
const UNSEEN = 5e-5;
/** On its way the notebook is kept within this share of the picture, from the middle. */
const IN_SIGHT = 0.3;
/** Share of the way at either end on which the eye leaves the notebook, or finds it. */
const ENDS = 0.22;

/**
 * The reader's eye on its way between a cabinet and the desk in the same room, and there. One camera shows it all, so
 * nothing is cut; while the reader is away from the desk the cabinet directs it.
 *
 * Each frame, let the cabinet take its step, if `needsShelf`, and then call `step`.
 */
export class Carry {
  readonly views: Views;
  #lettering = false;
  readonly #stage: LibraryStage;
  readonly #desk: WritingDesk;
  readonly #rig: CameraRig;
  readonly #controls: StudyControls;
  /** The reader's own, in the space of the place on the desk. */
  readonly #eye = new PerspectiveCamera(34, 1, 4, 6000);
  /** Where the cabinet has the camera, in the same space. */
  readonly #home: CameraPose;
  readonly #still = matchMedia('(prefers-reduced-motion: reduce)');
  readonly #drawn = new Matrix4();
  #drawnFov = 0;
  /** Until the cabinet need not move any more, s. */
  #moving = Infinity;
  #changed = true;

  /** @param seated the reader has been at the desk all along */
  constructor(stage: LibraryStage, desk: WritingDesk, seated = false) {
    this.#stage = stage;
    this.#desk = desk;
    this.#home = { position: new Vector3(), quaternion: new Quaternion(), fov: stage.camera.fov };
    this.#eye.aspect = stage.camera.aspect;
    const rig = (this.#rig = new CameraRig(this.#eye, (view, aspect, book, side) =>
      this.#lettering && view === 'desk'
        ? frameCover(aspect, book)
        : frameAtDesk(view, aspect, book, side),
    ));
    rig.still = this.#still.matches;
    this.#controls = new StudyControls(rig, stage.canvas);
    this.#controls.wheelAtDesk = false;
    this.#lookHome();
    rig.setView('desk', true);
    if (seated) this.#moving = 0;
    else rig.arriveFrom(this.#home, Infinity);
    const isStill = () => this.still;
    this.views = {
      get still() {
        return isStill();
      },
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
      arriveFrom: (_, seconds) => {
        rig.arriveFrom(this.#home, seconds);
        this.#moving = seconds + AFTER;
      },
      leaveTo: (_, seconds) => {
        rig.leaveTo(this.#home, seconds);
        this.#moving = Infinity;
      },
    };
  }

  /** Has the reader bend over the shut notebook, to write on its cover. */
  set lettering(lettering: boolean) {
    if (lettering === this.#lettering) return;
    this.#lettering = lettering;
    this.#rig.reframe();
  }

  /** Whether the cabinet has to move and be looked after. */
  get needsShelf(): boolean {
    return this.#moving > 0;
  }

  /** Something in the room is going to change, for so many seconds. */
  linger(seconds: number): void {
    this.#moving = Math.max(this.#moving, seconds);
  }

  /** On the way back, from now on, though the notebook has yet to be shut. */
  rise(): void {
    this.#moving = Infinity;
  }

  /** Whether the next picture would be like the last, but for the notebook. */
  get still(): boolean {
    if (this.needsShelf || this.#changed || this.#stage.camera.fov !== this.#drawnFov) return false;
    const [now, then] = [this.#stage.camera.matrixWorld.elements, this.#drawn.elements];
    // The last column is the place, in cm at arm's length; the others are directions.
    return now.every((n, i) => Math.abs(n - then[i]!) < (i < 12 ? UNSEEN : UNSEEN * 50));
  }

  step(dt: number): void {
    if (this.needsShelf) this.#lookHome();
    // Otherwise the stage has seen to it.
    else if (this.#desk.step(dt)) this.#changed = true;
    this.#moving -= dt;
    const rig = this.#rig;
    rig.still = this.#still.matches;
    rig.intent = !this.#controls.enabled;
    rig.hushed = rig.view !== 'desk';
    rig.update(dt);
    this.#place();
  }

  /** Turns the eye to the notebook on its way, if it is about to lose sight of it. Call it with where that is now. */
  follow(notebook: Vector3): void {
    const { away } = this.#rig;
    if (away <= 0 || away >= 1) return;
    const { camera } = this.#stage;
    const { smoothstep, degToRad, clamp } = MathUtils;
    const share = smoothstep(away, 0, ENDS) * smoothstep(1 - away, 0, ENDS);
    seen.copy(notebook);
    camera.worldToLocal(seen);
    const distance = Math.max(1, -seen.z);
    const up = Math.tan(degToRad(camera.fov / 2)) * IN_SIGHT;
    const beyond = (slope: number, limit: number) =>
      Math.atan(slope) - Math.atan(clamp(slope, -limit, limit));
    turn.setFromEuler(
      angles.set(
        share * beyond(seen.y / distance, up),
        -share * beyond(seen.x / distance, up * camera.aspect),
        0,
        'YXZ',
      ),
    );
    camera.quaternion.multiply(turn);
    camera.updateMatrixWorld();
  }

  /** @param moved whether the notebook has */
  draw(dt: number, moved: boolean): void {
    if (moved || this.#changed || this.needsShelf) this.#desk.redrawShadows();
    this.#changed = false;
    this.#stage.render(dt, true, 1 - this.#rig.away);
    this.#drawn.copy(this.#stage.camera.matrixWorld);
    this.#drawnFov = this.#stage.camera.fov;
  }

  /** Call after the stage has changed its size. */
  resize(): void {
    this.#lookHome();
    this.#eye.aspect = this.#stage.camera.aspect;
    this.#eye.updateProjectionMatrix();
    this.#rig.reframe(true);
    this.#rig.update(0);
    this.#place();
    this.#changed = true;
  }

  dispose(): void {
    this.#controls.dispose();
    const { camera } = this.#stage;
    camera.fov = this.#home.fov;
    camera.updateProjectionMatrix();
  }

  #lookHome(): void {
    const { camera } = this.#stage;
    const { bookAnchor } = this.#desk;
    bookAnchor.updateWorldMatrix(true, false);
    scratch.copy(bookAnchor.matrixWorld).invert().multiply(camera.matrixWorld);
    scratch.decompose(this.#home.position, this.#home.quaternion, scale);
  }

  #place(): void {
    const { camera } = this.#stage;
    scratch.multiplyMatrices(this.#desk.bookAnchor.matrixWorld, this.#eye.matrixWorld);
    scratch.decompose(camera.position, camera.quaternion, scale);
    if (camera.fov !== this.#eye.fov) {
      camera.fov = this.#eye.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }
}

/** Views of a notebook under the lamp, which stands to the left behind it. */
export function frameAtDesk(
  view: StudyView,
  aspect: number,
  book: BookExtent,
  side: PageSide,
): Framing {
  const { pageWidth: w, pageHeight: h, thickness } = book;
  if (view === 'close') return frameView(view, aspect, book, side);
  const portrait = MathUtils.smoothstep(1.3 - aspect, 0, 0.75);
  if (view === 'reading') {
    // Less from above than elsewhere, for as much of the lamp as there is room for.
    return fitRect(
      { minX: -w, maxX: w, minZ: -h / 2 - 7 * (1 - portrait), maxZ: h / 2, y: thickness * 0.6 },
      { pitch: MathUtils.degToRad(64), yaw: 0, distance: h * 3.1 },
      aspect,
      { width: 0.9, height: 0.92 },
    );
  }
  return fitRect(
    {
      minX: MathUtils.lerp(-32, -15, portrait),
      maxX: w + MathUtils.lerp(8, 3, portrait),
      minZ: -h / 2 - 26,
      maxZ: h / 2,
      y: 0,
    },
    { pitch: MathUtils.degToRad(46), yaw: MathUtils.degToRad(5), fov: 34 },
    aspect,
    { width: 0.86, height: 0.8 },
  );
}

/** A shut notebook that is written on, with the foot of the lamp. Its middle is at the origin. */
function frameCover(aspect: number, { pageWidth: w, pageHeight: h }: BookExtent): Framing {
  const portrait = MathUtils.smoothstep(1.3 - aspect, 0, 0.75);
  return fitRect(
    {
      minX: -w / 2 - MathUtils.lerp(12, 2, portrait),
      maxX: w / 2 + 2,
      minZ: -h / 2 - 3,
      maxZ: h / 2 + 1,
      y: 0,
    },
    { pitch: MathUtils.degToRad(60), yaw: MathUtils.degToRad(3), fov: 34 },
    aspect,
    { width: 0.92, height: 0.8 },
  );
}

const seen = new Vector3();
const angles = new Euler();
const turn = new Quaternion();
const scratch = new Matrix4();
const scale = new Vector3();
