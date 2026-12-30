import { MathUtils, Quaternion, Vector3 } from 'three';
import { copyPose, type ClosedBookPose } from './pose.ts';

/** Angle at which a book put down on a desk first touches it, along the spine, radians. */
const TOUCH = MathUtils.degToRad(2.2);
/** From that touch until the other edge is down, s: the fall of a board's width through 0.5 cm. */
const DROP = 0.09;
/** Then one rebound, too small to see as such but enough to give the book weight. */
const REBOUND = 0.075;
const REBOUND_ANGLE = 0.14;
/** Speed at which a book is put down, relative to the mean speed of its flight. */
const PUT_DOWN = 0.5;

/**
 * A closed book on its way between a place elsewhere and the stage. Both ends are in the space of the stage, and changes
 * in either are followed.
 */
export interface Voyage {
  readonly away: ClosedBookPose;
  readonly leaving: boolean;
  readonly done: boolean;
  /** Seconds until the book has come to rest. */
  readonly remaining: number;
  /** How far the stage is given over to the book, from 0 to 1. */
  readonly presence: number;
  /** 0 at the place away, 1 on the stage. */
  readonly distance: number;
  /** Moves on. True when, in this step, the book has come down on the desk. */
  step(dt: number): boolean;
  finish(): void;
  sample(out: ClosedBookPose): ClosedBookPose;
}

export interface FlightOptions {
  /** Away from the stage, or toward it. Default `arrive`. */
  direction?: 'arrive' | 'leave';
  /** Comes down on a surface rather than to rest in the air. */
  lands: boolean;
  /** The reader's eye, toward which the book is drawn as it leaves its shelf. Left out for one in the hand. */
  eye?: Vector3;
  /** Seconds spent at the place away before setting off from there. */
  after?: number;
  /** How present a book is that is sent away again before it has quite come. Default 1. */
  presence?: number;
}

/**
 * The way of a closed book between a place elsewhere and the stage: drawn out toward the reader, over in
 * an arc, and set down from above. At either end the pose is exactly the one given.
 */
export class Flight implements Voyage {
  /** Changes in either are followed, as when the camera that places them moves. */
  readonly away: ClosedBookPose;
  readonly stage: ClosedBookPose;
  readonly seconds: number;
  readonly #leaving: boolean;
  readonly #lands: boolean;
  readonly #eye: Vector3 | undefined;
  readonly #from: number;
  #time: number;

  constructor(away: ClosedBookPose, stage: ClosedBookPose, options: FlightOptions) {
    this.away = away;
    this.stage = stage;
    this.#leaving = options.direction === 'leave';
    this.#lands = options.lands;
    this.#eye = options.eye;
    this.#from = options.presence ?? 1;
    this.#time = -(options.after ?? 0);
    const distance = away.position.distanceTo(stage.position);
    this.seconds = MathUtils.clamp(0.7 + 0.07 * Math.sqrt(distance), 0.8, 1.9);
  }

  /** Including the moment it takes to settle. */
  get duration(): number {
    return this.seconds + (this.#lands && !this.#leaving ? DROP + REBOUND : 0);
  }

  get leaving(): boolean {
    return this.#leaving;
  }

  get done(): boolean {
    return this.#time >= this.duration;
  }

  /** Seconds until the book has come to rest. */
  get remaining(): number {
    return this.duration - this.#time;
  }

  /** How far the stage is given over to the book, from 0 to 1. */
  get presence(): number {
    return this.#from * this.distance;
  }

  /** Share of this flight that lies between the book and its place away: 0 there, 1 at the other end. */
  get distance(): number {
    return this.#leaving ? 1 - this.#progress : this.#progress;
  }

  get #progress(): number {
    return MathUtils.clamp(this.#time / this.seconds, 0, 1);
  }

  /** Moves on. True when, in this step, the book has come down on the desk. */
  step(dt: number): boolean {
    const down = this.seconds + DROP;
    const before = this.#time;
    this.#time = Math.min(this.duration, before + dt);
    return this.#lands && !this.#leaving && before < down && this.#time >= down;
  }

  finish(): void {
    this.#time = this.duration;
  }

  sample(out: ClosedBookPose): ClosedBookPose {
    const { away, stage } = this;
    const t = this.#progress;
    if (this.#leaving ? t === 1 : t === 0) return copyPose(away, out);
    if (this.#leaving ? t === 0 : this.done) return copyPose(stage, out);

    const landing = this.#lands && !this.#leaving;
    const along = landing ? ease(t, PUT_DOWN) : ease(t, 0);
    const u = this.#leaving ? 1 - along : along;

    const distance = away.position.distanceTo(stage.position);
    first.copy(away.position);
    if (this.#eye) {
      last.subVectors(this.#eye, away.position);
      first.add(last.setLength(Math.min(0.32 * distance, last.length() * 0.6)));
      first.y += 0.06 * distance;
    }
    last.copy(stage.position);
    // Down onto a desk; in the air, a little from below, as something lifted into view.
    last.y += this.#lands ? MathUtils.clamp(0.3 * distance, 6, 24) : -0.08 * distance;
    bezier(away.position, first, last, stage.position, u, out.position);

    const turned = MathUtils.smootherstep(u, 0.04, 0.94);
    out.quaternion.slerpQuaternions(away.quaternion, stage.quaternion, turned);
    // The wrist leads: a slight roll into the turn, gone at both ends.
    roll.setFromAxisAngle(FORWARD, 0.13 * Math.sin(Math.PI * u) ** 2);
    out.quaternion.premultiply(roll);

    const grown = MathUtils.smoothstep(u, 0.05, 0.75);
    for (const side of ['width', 'height', 'thickness'] as const) {
      out.size[side] = MathUtils.lerp(away.size[side], stage.size[side], grown);
    }
    if (this.#lands) this.#lean(out, this.#leaning(u));
    return out;
  }

  /** Angle by which the fore-edge is higher than the spine near the desk. */
  #leaning(u: number): number {
    if (this.#leaving) return 2 * TOUCH * Math.sin(Math.PI * MathUtils.clamp((1 - u) / 0.5, 0, 1));
    const since = this.#time - this.seconds;
    if (since <= 0) return TOUCH * MathUtils.smoothstep(u, 0.6, 0.97);
    if (since < DROP) return TOUCH * (1 - (since / DROP) ** 2);
    const s = (since - DROP) / REBOUND;
    return TOUCH * REBOUND_ANGLE * 4 * s * (1 - s);
  }

  /** Tilts the book about the edge of its spine that would rest on the desk. */
  #lean(pose: ClosedBookPose, angle: number): void {
    if (angle <= 0) return;
    first.set(-pose.size.width / 2, 0, 0).applyQuaternion(pose.quaternion);
    pose.position.add(first);
    roll.setFromAxisAngle(SPINE, angle);
    pose.quaternion.multiply(roll);
    first.set(pose.size.width / 2, 0, 0).applyQuaternion(pose.quaternion);
    pose.position.add(first);
  }
}

/** The quintic from 0 to 1 that starts at rest and ends, unaccelerated, with this speed. */
function ease(t: number, endSpeed: number): number {
  const rest = t * t * t * (10 - 15 * t + 6 * t * t);
  return rest + endSpeed * t * t * t * (-4 + 7 * t - 3 * t * t);
}

function bezier(a: Vector3, b: Vector3, c: Vector3, d: Vector3, t: number, out: Vector3): void {
  const s = 1 - t;
  out
    .copy(a)
    .multiplyScalar(s * s * s)
    .addScaledVector(b, 3 * s * s * t)
    .addScaledVector(c, 3 * s * t * t)
    .addScaledVector(d, t * t * t);
}

const FORWARD = new Vector3(0, 0, 1);
const SPINE = new Vector3(0, 0, 1);
const first = new Vector3();
const last = new Vector3();
const roll = new Quaternion();
