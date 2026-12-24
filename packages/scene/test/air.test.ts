import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Air } from '../src/Air.ts';

const speedAt = (air: Air, x: number, y: number, z: number): number => {
  const out = [0, 0, 0];
  air.velocityAt(x, y, z, out);
  return Math.hypot(...out);
};

describe('Air', () => {
  it('is divergence-free, so dust neither bunches up nor thins out', () => {
    const air = new Air();
    air.disturb(new Vector3(0, 10, 0), new Vector3(40, 15, -10));
    air.step(0.1);
    const h = 1e-3;
    const at = (x: number, y: number, z: number): number[] => {
      const out = [0, 0, 0];
      air.velocityAt(x, y, z, out);
      return out;
    };
    for (const [x, y, z] of [
      [1, 11, 2],
      [-4, 8, 3],
      [6, 14, -2],
    ] as const) {
      const divergence =
        (at(x + h, y, z)[0]! -
          at(x - h, y, z)[0]! +
          at(x, y + h, z)[1]! -
          at(x, y - h, z)[1]! +
          at(x, y, z + h)[2]! -
          at(x, y, z - h)[2]!) /
        (2 * h);
      expect(Math.abs(divergence)).toBeLessThan(1e-4);
    }
  });

  it('stirs only the air nearby, and settles again', () => {
    const air = new Air();
    const calm = speedAt(air, 0, 10, 0);
    const calmFar = speedAt(air, 50, 10, 0);
    air.disturb(new Vector3(0, 10, 0), new Vector3(50, 0, 0));
    expect(speedAt(air, 0, 10, 0)).toBeGreaterThan(calm + 15);
    expect(speedAt(air, 50, 10, 0)).toBeCloseTo(calmFar, 5);
    for (let i = 0; i < 60 * 8; i++) air.step(1 / 60);
    expect(air.stirred).toBe(false);
  });

  it('returns behind a puff: the flow beside it runs the other way', () => {
    const air = new Air();
    air.disturb(new Vector3(0, 10, 0), new Vector3(60, 0, 0));
    const out = [0, 0, 0];
    air.velocityAt(0, 10, 7, out);
    expect(out[0]).toBeLessThan(-2);
  });

  it('stays bounded when disturbed every frame, and ignores bad velocities', () => {
    const air = new Air();
    for (let i = 0; i < 300; i++) {
      air.disturb(new Vector3(i % 14, 6, 0), new Vector3(500, 200, 0));
      air.disturb(new Vector3(0, 6, 0), new Vector3(NaN, 0, 0));
      air.step(1 / 60);
      expect(speedAt(air, 7, 6, 0)).toBeLessThan(150);
    }
  });
});
