import type { Ray, Vector3 } from 'three';

/**
 * Height of the dome over which a held page travels, relative to its radius. The dome is a parabola,
 * twice as steep at the rim; seen from shallower than that, its near side would hide the rim.
 */
const DOME = 0.52;

/**
 * Where a hand holding the page should be for the pointer ray `ray`: on a low dome over the
 * spread, whose rim passes through the point where the page was taken. The page therefore starts
 * under the pointer, rises as it crosses the gutter and comes down under the pointer again.
 *
 * The rim lies at height `leftY` at x = centre - radius and at `rightY` on the other side.
 * Writes to `out`.
 */
export function pagePoint(
  ray: Ray,
  centre: number,
  radius: number,
  leftY: number,
  rightY: number,
  out: Vector3,
): Vector3 {
  const { origin: o, direction: d } = ray;
  // Shearing the rim level and scaling turns the dome into y = 1 - x².
  const slope = (rightY - leftY) / (2 * radius);
  const middle = (leftY + rightY) / 2;
  const ox = (o.x - centre) / radius;
  const dx = d.x / radius;
  const oy = (o.y - middle - slope * (o.x - centre)) / (DOME * radius);
  const dy = (d.y - slope * d.x) / (DOME * radius);

  // Where the ray meets the level of the rim; beyond it the hand slides along the desk.
  let t = dy < -1e-6 ? -oy / dy : 1e4;
  if (Math.abs(ox + dx * t) < 1) {
    const b = 2 * ox * dx + dy;
    const c = ox * ox + oy - 1;
    // The first of the two crossings, in the form that survives dx = 0.
    t = (2 * c) / (-b + Math.sqrt(Math.max(0, b * b - 4 * dx * dx * c)));
  }
  const x = Math.max(-1.05, Math.min(1.05, ox + dx * t));
  out.x = centre + x * radius;
  out.y = middle + slope * x * radius + Math.max(0, oy + dy * t) * DOME * radius;
  out.z = o.z + d.z * t;
  return out;
}

/**
 * Angle at which a point turning about a hinge comes closest to `ray`. The hinge runs along z
 * through (`hingeX`, `hingeY`); the point keeps its `z` and its distance `radius`.
 */
export function hingeAngle(
  ray: Ray,
  hingeX: number,
  hingeY: number,
  radius: number,
  z: number,
  from: number,
  to: number,
): number {
  const { origin: o, direction: d } = ray;
  const distance = (angle: number) => {
    const px = hingeX + radius * Math.cos(angle) - o.x;
    const py = hingeY + radius * Math.sin(angle) - o.y;
    const pz = z - o.z;
    const along = px * d.x + py * d.y + pz * d.z;
    return px * px + py * py + pz * pz - along * along;
  };
  let low = from;
  let high = to;
  let best = from;
  // A coarse scan finds the right minimum, two finer ones place it to within a few arc minutes.
  for (let pass = 0; pass < 3; pass++) {
    const step = (high - low) / 32;
    let least = Infinity;
    for (let i = 0; i <= 32; i++) {
      const value = distance(low + step * i);
      if (value < least) {
        least = value;
        best = low + step * i;
      }
    }
    low = Math.max(from, best - step);
    high = Math.min(to, best + step);
  }
  return best;
}
