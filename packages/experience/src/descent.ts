import type { BookSize } from '@turner/core';
import { type ClosedBookPose, copyPose, type Voyage } from '@turner/reading';
import type { CameraPose } from '@turner/scene/rig';
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

/** Seconds for the way down by its length in cm, and the share of that for the way back. */
const PACE = { least: 1.9, most: 2.4, around: 1.5, speed: 130, back: 0.8 };
/** Time constant with which the traveller takes up another pace, or turns round, s. */
const RELUCTANCE = 0.16;
/** How much faster it goes for a reader who does not want to wait. */
const HURRY = 2.4;
/** Shares of the way: in which the eye gets up to speed and slows down again, */
const RAMP = 0.36;
/** in which the notebook moves from the hand to where the reader will see it on the desk, */
const PARTING = { from: 0.24, to: 0.9 };
/** in which it is let go of by the eye, and no longer goes with it, */
const RELEASE = { from: 0.6, to: 0.94 };
/** and in which it sinks onto the desk from above, by so many cm, with a little speed left. */
const SINKING = { from: 0.6, to: 0.965, height: 9, speed: 0.3 };
/** How much sooner an eye rises than it goes along that has to come up over the edge of the desk, by cm of the rise. */
const RISING = { over: 45, sooner: 0.3, later: 0.25 };
/** The spine comes down first, by this angle, radians. */
const LEAN = MathUtils.degToRad(2);
/** Between the pile that a notebook is laid on and the hand; the last few cm are straight down onto it. */
const LAYING = { from: 0.03, to: 0.6, above: 5 };
/** Shares of the way in which the place above the pile, too, comes to go with the eye, so that it stays in the picture. */
const FOLLOWING = { from: 0.02, to: 0.2 };

/**
 * The one way of the eye and of a notebook between a hanging folder and the desk. The notebook is held before the eye
 * while that travels, so that it all but rests in the picture and the room goes by behind it. The same way serves in both
 * directions, and can be turned round anywhere.
 *
 * All poses are in the space of the place on the desk.
 */
export class Descent implements Voyage {
  readonly away: ClosedBookPose;
  /** Set for a notebook that is brought all the way to `away`: how it is held before the eye on the way there. */
  hand: ClosedBookPose | undefined;
  leaving = false;
  readonly #stage: ClosedBookPose;
  readonly #seconds: number;
  /** Where the eye is when the notebook is at `away`, and now. Both are read in each step. */
  readonly #home: CameraPose;
  readonly #eye: CameraPose;
  /** Where it will be. */
  readonly #desk: CameraPose;
  #share = 0;
  #rate = 0;
  #hurried = false;
  #down = false;

  constructor(
    ends: { away: ClosedBookPose; stage: ClosedBookPose },
    eyes: { home: CameraPose; desk: CameraPose; now: CameraPose },
  ) {
    this.away = ends.away;
    this.#stage = ends.stage;
    this.#home = eyes.home;
    this.#eye = eyes.now;
    this.#desk = eyes.desk;
    const length = eyes.home.position.distanceTo(eyes.desk.position);
    this.#seconds = MathUtils.clamp(PACE.around + length / PACE.speed, PACE.least, PACE.most);
    this.#rate = 1 / this.#seconds;
  }

  get done(): boolean {
    return this.#share === (this.leaving ? 0 : 1);
  }

  get remaining(): number {
    const left = this.leaving ? this.#share : 1 - this.#share;
    return left / Math.abs(this.#pace);
  }

  get distance(): number {
    return this.#share;
  }

  get presence(): number {
    return this.#share;
  }

  hurry(): void {
    this.#hurried = true;
  }

  /** Lays the way back from where the notebook is on the desk now. */
  turnBack(): void {
    this.leaving = true;
    this.#hurried = false;
    if (this.#share === 1) this.#rate = 0;
  }

  /** Moves on. Call before the eye is placed; `step` then says what came of it. */
  advance(dt: number): void {
    if (this.done) return;
    const goal = this.#pace;
    this.#rate = goal + (this.#rate - goal) * Math.exp(-dt / RELUCTANCE);
    this.#share = MathUtils.clamp(this.#share + this.#rate * dt, 0, 1);
    this.#down = this.done && !this.leaving;
  }

  /** The desk's share of the eye: along the floor, and up or down. */
  get toward(): { along: number; up: number } {
    const s = this.#share;
    const rise = this.#desk.position.y - this.#home.position.y;
    const early = MathUtils.clamp(rise / RISING.over, 0, 1);
    const later = RISING.later * early;
    return {
      along: cruise(Math.max(0, (s - later) / (1 - later)), RAMP),
      up: cruise(Math.min(1, s * (1 + RISING.sooner * early)), RAMP),
    };
  }

  step(): boolean {
    const down = this.#down;
    this.#down = false;
    return down;
  }

  finish(): void {
    this.#share = this.leaving ? 0 : 1;
    this.#down = false;
  }

  sample(out: ClosedBookPose): ClosedBookPose {
    const s = this.#share;
    if (s === 0) return copyPose(this.away, out);
    const stage = this.#stage;
    if (s === 1) return copyPose(stage, out);
    const { smoothstep, smootherstep, lerp, clamp } = MathUtils;

    // As if fastened to the eye.
    carried
      .compose(this.#eye.position, this.#eye.quaternion, unit)
      .multiply(home.compose(this.#home.position, this.#home.quaternion, unit).invert());
    const { position, quaternion } = this.hand ?? this.away;
    out.position.copy(position).applyMatrix4(carried);
    out.quaternion.copy(quaternion).premultiply(turn.setFromRotationMatrix(carried));
    if (this.hand) {
      const { away } = this;
      const w = smootherstep(s, LAYING.from, LAYING.to);
      over.copy(away.position).applyMatrix4(carried);
      over.lerpVectors(away.position, over, smootherstep(s, FOLLOWING.from, FOLLOWING.to));
      out.position.lerpVectors(over, out.position, w);
      up.set(0, LAYING.above * smoothstep(s, 0, 0.16) * (1 - w), 0);
      out.position.add(up.applyQuaternion(away.quaternion));
      out.quaternion.slerpQuaternions(away.quaternion, out.quaternion, w);
    }

    // As the reader will see it from the desk, and in the end where it is.
    later
      .compose(this.#eye.position, this.#eye.quaternion, unit)
      .multiply(home.compose(this.#desk.position, this.#desk.quaternion, unit).invert());
    const parted = smootherstep(s, PARTING.from, PARTING.to);
    const free = smootherstep(s, RELEASE.from, RELEASE.to);
    const k = clamp((s - SINKING.from) / (SINKING.to - SINKING.from), 0, 1);
    const height = 1 - k * k * (3 - 2 * k) + SINKING.speed * k * k * (1 - k);
    up.copy(stage.position).applyMatrix4(later).lerp(stage.position, free);
    up.y += SINKING.height * height;
    out.position.lerp(up, parted);
    turned.copy(stage.quaternion).premultiply(turn.setFromRotationMatrix(later));
    out.quaternion.slerp(turned.slerp(stage.quaternion, free), parted);

    const grown = smoothstep(s, 0.05, 0.6);
    for (const side of ['width', 'height', 'thickness'] as const satisfies (keyof BookSize)[])
      out.size[side] = lerp(this.away.size[side], stage.size[side], grown);

    const angle = LEAN * smoothstep(s, 0.6, 0.9) * (1 - smoothstep(s, 0.94, 1));
    up.set(-out.size.width / 2, 0, 0).applyQuaternion(out.quaternion);
    out.position.add(up);
    out.quaternion.multiply(turn.setFromAxisAngle(SPINE, angle));
    up.set(out.size.width / 2, 0, 0).applyQuaternion(out.quaternion);
    out.position.add(up);
    return out;
  }

  /** Of the way per second, less than 0 on the way back. */
  get #pace(): number {
    const pace = (this.#hurried ? HURRY : 1) / this.#seconds;
    return this.leaving ? -pace / PACE.back : pace;
  }
}

/** From 0 to 1 at an even speed, but for a share of the time at either end that it takes to get up to it and to stop. */
function cruise(t: number, ramp: number): number {
  if (t > 0.5) return 1 - cruise(1 - t, ramp);
  const x = Math.min(t / ramp, 1);
  return ((x * x * x - (x * x * x * x) / 2) * ramp + Math.max(0, t - ramp)) / (1 - ramp);
}

const SPINE = new Vector3(0, 0, 1);
const unit = new Vector3(1, 1, 1);
const up = new Vector3();
const over = new Vector3();
const turn = new Quaternion();
const carried = new Matrix4();
const home = new Matrix4();
const later = new Matrix4();
const turned = new Quaternion();
