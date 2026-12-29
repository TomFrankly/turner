import { MathUtils, type PerspectiveCamera, type Quaternion, Vector3 } from 'three';
import {
  type BookExtent,
  eyeDirection,
  type Framing,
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

/** Where a camera is and how wide it sees, in the world. */
export interface CameraPose {
  position: Vector3;
  quaternion: Quaternion;
  /** Vertical field of view, degrees. */
  fov: number;
}

/** A pose for each view of a book, given the frame's width / height. */
export type FrameView = (
  view: StudyView,
  aspect: number,
  book: BookExtent,
  side: PageSide,
) => Framing;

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
  /** Holds the head still while the hand is busy, so that what is held moves with the pointer alone. */
  intent = false;
  /** Holds the breath, so that a picture in which nothing else moves comes to rest. */
  hushed = false;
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
  private readonly ease = new Spring(1);
  private time = 0;
  /** A pose from outside that the camera is leaving or going to, and how much of it there is, 0 to 1. */
  private visit: { pose: CameraPose; share: number; rate: number } | null = null;

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly frame: FrameView = frameView,
  ) {}

  /** Starts at `pose` and travels from there to the current view. */
  arriveFrom(pose: CameraPose, seconds: number): void {
    this.settle();
    this.visit = { pose, share: 1, rate: this.still ? -Infinity : -1 / seconds };
  }

  /** Travels to `pose` and stays there until another view or arrival is asked for. */
  leaveTo(pose: CameraPose, seconds: number): void {
    const share = this.visit?.pose === pose ? this.visit.share : 0;
    this.visit = { pose, share, rate: this.still ? Infinity : 1 / seconds };
  }

  /** How much there is of a pose from outside in the present one, 0 to 1. */
  get away(): number {
    return this.visit ? MathUtils.smootherstep(this.visit.share, 0, 1) : 0;
  }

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
    const framing = this.frame(this.view, this.camera.aspect, this.book, this.side);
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
    if (this.intent) return;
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
    const { pose, offset, pointer, camera } = this;
    this.ease.goal = this.intent || this.hushed ? 0 : 1;
    this.time += dt * this.ease.step(dt, HANDLING);
    if (this.intent) for (const spring of [pointer.x, pointer.y]) spring.goal = spring.value;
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
    const fov = this.mixVisit(dt, pose.fov.value);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  /** Draws the camera toward the visited pose; returns the field of view between the two. */
  private mixVisit(dt: number, fov: number): number {
    const { visit, camera } = this;
    if (!visit) return fov;
    // The picture before the first step is exactly the visited one, so that a cut to it cannot be seen.
    const w = MathUtils.smootherstep(visit.share, 0, 1);
    if (w === 1) {
      camera.position.copy(visit.pose.position);
      camera.quaternion.copy(visit.pose.quaternion);
    } else {
      camera.position.lerp(visit.pose.position, w);
      camera.quaternion.slerp(visit.pose.quaternion, w);
    }
    if (visit.rate < 0 && visit.share === 0) this.visit = null;
    visit.share = MathUtils.clamp(visit.share + visit.rate * dt || 0, 0, 1);
    return w === 1 ? visit.pose.fov : MathUtils.lerp(fov, visit.pose.fov, w);
  }
}
