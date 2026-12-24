import type { Vector3 } from 'three';

const MAX_PUFFS = 12;
/** Speed of the air at the heart of a puff, as a fraction of whatever pushed it. */
const COUPLING = 0.55;
const MAX_SPEED = 70;
/** Seconds for a puff to lose 63% of its speed. */
const DECAY_TIME = 1.1;
/** Radius of a fresh puff, cm, and its growth as momentum diffuses, cm/s. */
const RADIUS = 5;
const SPREAD = 5;

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  age: number;
}

/**
 * The air over the desk: a slow, wandering draught plus the puffs left behind by moving pages.
 *
 * Both parts are divergence-free, so that dust swirls and never bunches up. The draught is a sum of
 * shear waves, each component independent of its own coordinate. A puff is the curl of the vector
 * potential ½ exp(−r²/R²) (V × r): a jet along V with a return flow around it.
 */
export class Air {
  private readonly puffs: Puff[] = [];
  private time = 0;

  /** Position in cm, velocity in cm/s. Safe to call every frame while something moves. */
  disturb(position: Vector3, velocity: Vector3): void {
    const speed = velocity.length();
    if (!(speed > 1)) return;
    const scale = (COUPLING * Math.min(speed, MAX_SPEED)) / speed;
    const vx = velocity.x * scale;
    const vy = velocity.y * scale;
    const vz = velocity.z * scale;

    // Successive calls along one movement feed the same puff rather than filling the list.
    for (const puff of this.puffs) {
      const distance = Math.hypot(puff.x - position.x, puff.y - position.y, puff.z - position.z);
      if (puff.age < 0.12 && distance < RADIUS * 0.8) {
        puff.x = position.x;
        puff.y = position.y;
        puff.z = position.z;
        puff.vx += (vx - puff.vx) * 0.5;
        puff.vy += (vy - puff.vy) * 0.5;
        puff.vz += (vz - puff.vz) * 0.5;
        return;
      }
    }
    if (this.puffs.length === MAX_PUFFS) this.puffs.shift();
    this.puffs.push({
      x: position.x,
      y: position.y,
      z: position.z,
      vx,
      vy,
      vz,
      radius: RADIUS,
      age: 0,
    });
  }

  get stirred(): boolean {
    return this.puffs.length > 0;
  }

  step(dt: number): void {
    this.time += dt;
    const decay = Math.exp(-dt / DECAY_TIME);
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const puff = this.puffs[i]!;
      puff.age += dt;
      puff.radius += SPREAD * dt;
      puff.vx *= decay;
      puff.vy *= decay;
      puff.vz *= decay;
      // A puff carries itself along at a fraction of its core speed.
      puff.x += puff.vx * 0.4 * dt;
      puff.y = Math.max(puff.y + puff.vy * 0.4 * dt, 0);
      puff.z += puff.vz * 0.4 * dt;
      if (puff.vx ** 2 + puff.vy ** 2 + puff.vz ** 2 < 0.04) this.puffs.splice(i, 1);
    }
  }

  /** Writes the velocity of the air at a point, cm/s, into `out[0..2]`. */
  velocityAt(x: number, y: number, z: number, out: Float32Array | number[]): void {
    const t = this.time;
    let u =
      0.42 * Math.sin(0.071 * z + 0.11 * t) +
      0.3 * Math.sin(0.19 * y - 0.17 * t + 1.3) +
      0.12 * Math.sin(0.43 * z + 0.31 * t);
    let v =
      0.2 * Math.sin(0.083 * x - 0.13 * t) +
      0.16 * Math.sin(0.17 * z + 0.19 * t + 2.1) +
      0.1 * Math.sin(0.39 * x + 0.23 * t);
    let w =
      0.36 * Math.sin(0.067 * x + 0.09 * t + 0.7) +
      0.24 * Math.sin(0.21 * y + 0.15 * t) +
      0.1 * Math.sin(0.37 * x - 0.27 * t);
    for (const puff of this.puffs) {
      const rx = x - puff.x;
      const ry = y - puff.y;
      const rz = z - puff.z;
      const inverse = 1 / (puff.radius * puff.radius);
      const s = (rx * rx + ry * ry + rz * rz) * inverse;
      if (s > 9) continue;
      const falloff = Math.exp(-s);
      const along = falloff * (1 - s);
      const radial = falloff * (rx * puff.vx + ry * puff.vy + rz * puff.vz) * inverse;
      u += along * puff.vx + radial * rx;
      v += along * puff.vy + radial * ry;
      w += along * puff.vz + radial * rz;
    }
    out[0] = u;
    out[1] = v;
    out[2] = w;
  }
}
