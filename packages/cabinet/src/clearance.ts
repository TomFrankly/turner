import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import { Vector3 } from 'three';

/** The box around a notebook: its middle, three directions, and half of its size along each. */
export interface Solid {
  middle: readonly [number, number, number];
  /** Unit vectors, one after the other. */
  axes: readonly number[];
  half: readonly [number, number, number];
  /** Of a ball around it. */
  radius: number;
}

const x = new Vector3();
const y = new Vector3();
const z = new Vector3();

/** @param pose in a standing book's axes, with the origin at the middle of its foot */
export function solidOf(
  { position, quaternion }: Pose,
  { width, height, thickness }: BookSize,
): Solid {
  x.set(1, 0, 0).applyQuaternion(quaternion);
  y.set(0, 1, 0).applyQuaternion(quaternion);
  z.set(0, 0, 1).applyQuaternion(quaternion);
  const up = height / 2;
  return {
    middle: [position.x + y.x * up, position.y + y.y * up, position.z + y.z * up],
    axes: [x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z],
    half: [thickness / 2, up, width / 2],
    radius: Math.hypot(thickness, height, width) / 2,
  };
}

/** Whether there is at least so much air between two boxes, cm. Two of them are apart if some axis parts them. */
export function apart(a: Solid, b: Solid, air: number): boolean {
  const dx = b.middle[0] - a.middle[0];
  const dy = b.middle[1] - a.middle[1];
  const dz = b.middle[2] - a.middle[2];
  if (Math.hypot(dx, dy, dz) > a.radius + b.radius + air) return true;
  const parts = (nx: number, ny: number, nz: number): boolean => {
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-3) return false;
    let reach = 0;
    for (const { axes, half } of [a, b])
      for (let i = 0; i < 3; i++)
        reach +=
          half[i]! * Math.abs(axes[3 * i]! * nx + axes[3 * i + 1]! * ny + axes[3 * i + 2]! * nz);
    return Math.abs(dx * nx + dy * ny + dz * nz) - reach >= air * length;
  };
  for (const { axes } of [a, b])
    for (let i = 0; i < 9; i += 3) if (parts(axes[i]!, axes[i + 1]!, axes[i + 2]!)) return true;
  for (let i = 0; i < 9; i += 3)
    for (let j = 0; j < 9; j += 3) {
      const [px, py, pz] = [a.axes[i]!, a.axes[i + 1]!, a.axes[i + 2]!];
      const [qx, qy, qz] = [b.axes[j]!, b.axes[j + 1]!, b.axes[j + 2]!];
      if (parts(py * qz - pz * qy, pz * qx - px * qz, px * qy - py * qx)) return true;
    }
  return false;
}
