import type { Pose } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';

/** Up and down, about the axis across, and about the one up the page: 1/s. They do not keep time with each other. */
const RATES = [3.4, 3, 2.6] as const;
/** Share of the critical damping. All of it has died away after some two seconds. */
const DAMPING = 0.55;
/** What it sets off with on arriving, and when something is laid on it or taken off: cm/s and radians/s. */
const ARRIVING = [1.5, 0.02, -0.022] as const;
const LANDING = [-2.6, 0.012, 0.03] as const;
/** Slower and nearer than this it is at rest, in cm and radians. */
const STILL = [0.02, 0.0004, 0.0004] as const;

const turn = new Quaternion();
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);

/** The slight movement of something that hangs in the air. It dies away, so that nothing has to be drawn for it. */
export class Float {
  private readonly x = [0, 0, 0];
  private readonly v = [0, 0, 0];

  arrive(): void {
    ARRIVING.forEach((speed, i) => (this.v[i]! += speed));
  }

  /** @param strength 1 as a notebook is laid on it, less than 0 as one is taken off */
  land(strength = 1): void {
    LANDING.forEach((speed, i) => (this.v[i]! += strength * speed));
  }

  /** Returns true while it moves. */
  step(dt: number): boolean {
    if ([...this.x, ...this.v].every((value) => value === 0)) return false;
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let n = 0; n < steps; n++)
      RATES.forEach((rate, i) => {
        this.v[i]! -= (rate * rate * this.x[i]! + 2 * DAMPING * rate * this.v[i]!) * h;
        this.x[i]! += this.v[i]! * h;
      });
    if (STILL.every((d, i) => Math.abs(this.x[i]!) < d && Math.abs(this.v[i]!) < 3 * d))
      for (const values of [this.x, this.v]) values.fill(0);
    return true;
  }

  /** Moves a plane. @param share how much of it is to be seen */
  apply(plane: Pose, share: number, out: Pose): Pose {
    const [up, across, along] = this.x as [number, number, number];
    out.position.copy(plane.position);
    out.position.y += up * share;
    out.quaternion
      .copy(plane.quaternion)
      .multiply(turn.setFromAxisAngle(X, across * share))
      .multiply(turn.setFromAxisAngle(Y, along * share));
    return out;
  }
}
