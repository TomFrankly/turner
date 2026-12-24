import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { gliding, type Motion, reversed, taking } from '../src/motion.ts';
import { pose } from '../src/pose.ts';

const size = { width: 14, height: 22, thickness: 3 };
const take = () => {
  const rest = pose();
  rest.position.set(10, 100, 15);
  const held = pose();
  held.position.set(0, 90, 90);
  held.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2);
  const out = new Vector3(0, 0, 1);
  return {
    rest,
    held,
    motion: taking({ size, rest, held, out, headroom: 4, upright: true, eased: 0 }),
  };
};
const at = (motion: Motion, time: number) => {
  const result = pose();
  const shelter = motion.sample(time, result);
  return { ...result, shelter };
};

describe('taking a book', () => {
  it('leads from its place on the shelf to the hand', () => {
    const { rest, held, motion } = take();
    const first = at(motion, 0);
    const last = at(motion, motion.duration);
    expect(first.position.distanceTo(rest.position)).toBeLessThan(1e-3);
    expect(first.quaternion.angleTo(rest.quaternion)).toBeLessThan(1e-3);
    expect(last.position.distanceTo(held.position)).toBeLessThan(1e-3);
    expect(last.quaternion.angleTo(held.quaternion)).toBeLessThan(1e-3);
    expect([first.shelter, last.shelter]).toEqual([1, 0]);
  });

  it('does not pass through its neighbours, the shelf or the shelf above', () => {
    const { rest, motion } = take();
    for (let time = 0; time < motion.duration; time += 0.01) {
      const { position, quaternion } = at(motion, time);
      for (let corner = 0; corner < 8; corner++) {
        const point = new Vector3(
          (corner & 1 ? 0.5 : -0.5) * size.thickness,
          corner & 2 ? size.height : 0,
          (corner & 4 ? 0.5 : -0.5) * size.width,
        )
          .applyQuaternion(quaternion)
          .add(position)
          .sub(rest.position);
        // Beyond the spines of its neighbours it may go where it likes.
        if (point.z > size.width / 2 + 1) continue;
        expect(Math.abs(point.x), `at ${time.toFixed(2)} s`).toBeLessThan(
          size.thickness / 2 + 0.35,
        );
        expect(point.y, `at ${time.toFixed(2)} s`).toBeGreaterThan(-0.2);
        expect(point.y, `at ${time.toFixed(2)} s`).toBeLessThan(size.height + 4);
      }
    }
  });

  it('is retraced when the book is put back', () => {
    const { rest, held, motion } = take();
    const back = reversed(motion, 1.35);
    expect(back.duration).toBeCloseTo(1.35);
    expect(at(back, 0).position.distanceTo(held.position)).toBeLessThan(1e-3);
    expect(at(back, back.duration).position.distanceTo(rest.position)).toBeLessThan(1e-3);
  });
});

it('glides without leaving the line between two places', () => {
  const [from, to] = [pose(), pose()];
  to.position.set(10, 0, 0);
  const motion = gliding(from, to, 0.5, [1, 0]);
  let last = 0;
  for (let time = 0; time <= 0.5; time += 0.05) {
    const { x, y } = at(motion, time).position;
    expect(y).toBeCloseTo(0);
    expect(x).toBeGreaterThanOrEqual(last);
    last = x;
  }
});
