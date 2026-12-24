import { MathUtils, type PerspectiveCamera, Vector3 } from 'three';
import {
  type BookExtent,
  eyeDirection,
  frameView,
  type PageSide,
  type StudyView,
} from './framing.ts';
import { Spring } from './spring.ts';

const DEG = Math.PI / 180;

/** Natural frequencies, 1/s. A critically damped spring is within 2% of its goal after 5.8 / omega. */
const TRAVEL = 3.4;
const HANDLING = 13;
const DRIFT = 2.2;

interface Limits {
  yaw: number;
  minPitch: number;
  maxPitch: number;
  minZoom: number;
  maxZoom: number;
  /** Idle motion and pointer parallax, relative to the desk view. */
  liveliness: number;
}

const LIMITS: Record<StudyView, Limits> = {
  desk: {
    yaw: 38 * DEG,
    minPitch: 9 * DEG,
    maxPitch: 78 * DEG,
    minZoom: 0.55,
    maxZoom: 1.25,
    liveliness: 1,
  },
  reading: {
    yaw: 24 * DEG,
    minPitch: 28 * DEG,
    maxPitch: 89 * DEG,
    minZoom: 0.4,
    maxZoom: 1.3,
    liveliness: 0.06,
  },
  close: {
    yaw: 24 * DEG,
    minPitch: 28 * DEG,
    maxPitch: 89 * DEG,
    minZoom: 0.55,
    maxZoom: 1.9,
    liveliness: 0.03,
  },
};

/**
 * The reader's head. A view supplies the pose, the reader's own looking about is an offset from it,
 * and breathing and parallax are laid on top. Everything passes through critically damped springs.
 */
export class CameraRig {
  view: StudyView = 'desk';
  /** The page shown by the close view when the frame has room for only one. */
  side: PageSide = 'right';
  /** Honours prefers-reduced-motion: no idle motion, and views change at once. */
  still = false;
  book: BookExtent = { pageWidth: 14, pageHeight: 21, thickness: 3 };

  private readonly pose = {
    x: new Spring(0),
    y: new Spring(0),
    z: new Spring(0),
    pitch: new Spring(0),
    yaw: new Spring(0),
    distance: new Spring(60),
    fov: new Spring(40),
  };
  private readonly offset = {
    yaw: new Spring(0),
    pitch: new Spring(0),
    zoom: new Spring(1),
    x: new Spring(0),
    z: new Spring(0),
  };
  private readonly pointer = { x: new Spring(0), y: new Spring(0) };
  private readonly target = new Vector3();
  private readonly direction = new Vector3();
  private liveliness = new Spring(1);
  private time = 0;

  constructor(readonly camera: PerspectiveCamera) {}

  /** Distance from the eye to what it looks at, cm. */
  get focusDistance(): number {
    return this.pose.distance.value * this.offset.zoom.value;
  }

  setView(view: StudyView, immediate: boolean): void {
    this.view = view;
    this.reframe();
    for (const [key, spring] of Object.entries(this.offset)) spring.goal = key === 'zoom' ? 1 : 0;
    this.liveliness.goal = LIMITS[view].liveliness;
    if (immediate || this.still) this.settle();
  }

  /** Recomputes the pose after the frame's shape or the book has changed. */
  reframe(immediate = false): void {
    const framing = frameView(this.view, this.camera.aspect, this.book, this.side);
    this.pose.x.goal = framing.target.x;
    this.pose.y.goal = framing.target.y;
    this.pose.z.goal = framing.target.z;
    this.pose.pitch.goal = framing.pitch;
    this.pose.yaw.goal = framing.yaw;
    this.pose.distance.goal = framing.distance;
    this.pose.fov.goal = framing.fov;
    if (immediate) for (const spring of Object.values(this.pose)) spring.snap();
  }

  settle(): void {
    for (const spring of Object.values(this.pose)) spring.snap();
    for (const spring of Object.values(this.offset)) spring.snap();
    this.liveliness.snap();
  }

  /** Turns the view about its target. Radians. */
  orbit(yaw: number, pitch: number): void {
    const limits = LIMITS[this.view];
    const base = this.pose.pitch.goal;
    this.offset.yaw.goal = MathUtils.clamp(this.offset.yaw.goal + yaw, -limits.yaw, limits.yaw);
    this.offset.pitch.goal = MathUtils.clamp(
      this.offset.pitch.goal + pitch,
      limits.minPitch - base,
      limits.maxPitch - base,
    );
  }

  /** Slides the view over the desk by a movement given in fractions of the frame's height. */
  pan(dx: number, dy: number): void {
    const height = 2 * this.focusDistance * Math.tan((this.pose.fov.value * DEG) / 2);
    this.offset.x.goal += dx * height;
    this.offset.z.goal += (dy * height) / Math.sin(this.pose.pitch.goal);
    this.confinePan();
  }

  /** Multiplies the distance to the target. */
  zoom(factor: number): void {
    const { minZoom, maxZoom } = LIMITS[this.view];
    this.offset.zoom.goal = MathUtils.clamp(this.offset.zoom.goal * factor, minZoom, maxZoom);
    this.confinePan();
  }

  /** Pointer position in the frame, each axis from -1 to 1. */
  glance(x: number, y: number): void {
    this.pointer.x.goal = x;
    this.pointer.y.goal = y;
  }

  /** Keeps the middle of the frame on the book; zoomed out, there is nowhere to pan to. */
  private confinePan(): void {
    const { pageWidth, pageHeight } = this.book;
    const room =
      this.view === 'close' ? 1 : MathUtils.clamp(1.12 - this.offset.zoom.goal, 0, 1) * 1.4;
    const { x, z } = this.offset;
    const baseX = this.pose.x.goal;
    const baseZ = this.pose.z.goal;
    x.goal = MathUtils.clamp(
      x.goal,
      -pageWidth * room - baseX * room,
      pageWidth * room - baseX * room,
    );
    z.goal = MathUtils.clamp(
      z.goal,
      (-pageHeight / 2 - baseZ) * room,
      (pageHeight / 2 - baseZ) * room,
    );
  }

  update(dt: number): void {
    this.time += dt;
    const { pose, offset, pointer, camera } = this;
    for (const spring of Object.values(pose)) spring.step(dt, TRAVEL);
    for (const spring of Object.values(offset)) spring.step(dt, HANDLING);
    const lively = this.still ? 0 : this.liveliness.step(dt, TRAVEL);
    const px = pointer.x.step(dt, DRIFT) * lively;
    const py = pointer.y.step(dt, DRIFT) * lively;

    // Breathing: about fourteen breaths a minute, with a slower sway of the head.
    const breath = Math.sin(this.time * 1.45) * 0.16 * lively;
    const sway = Math.sin(this.time * 0.37 + 1) * 0.22 * lively;

    const pitch = pose.pitch.value + offset.pitch.value + py * 1.1 * DEG;
    const yaw = pose.yaw.value + offset.yaw.value + px * 2.2 * DEG;
    this.target.set(pose.x.value + offset.x.value, pose.y.value, pose.z.value + offset.z.value);
    eyeDirection(pitch, yaw, this.direction);
    camera.position.copy(this.target).addScaledVector(this.direction, this.focusDistance);
    camera.position.x += sway;
    camera.position.y += breath;
    camera.lookAt(this.target.x + sway * 0.6, this.target.y + breath * 0.5, this.target.z);
    if (camera.fov !== pose.fov.value) {
      camera.fov = pose.fov.value;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }
}
