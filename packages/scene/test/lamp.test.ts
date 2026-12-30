import { Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { BankersLamp } from '../src/BankersLamp.ts';

const lamp = new BankersLamp({
  beam: { from: new Vector3(0, 60, 0), to: new Vector3(0, 0, 20), near: 10, far: 100 },
  shadowMap: 64,
});
/** From straight above, as the reader sees it. */
const over = (x: number, z: number) => new Raycaster(new Vector3(x, 100, z), new Vector3(0, -1, 0));

it('is where it is seen', () => {
  expect(lamp.isHit(over(0, 3))).toBe(true);
  expect(lamp.isHit(over(11, 5))).toBe(true);
  // Beside the glass, before it and behind it.
  for (const [x, z] of [
    [14.5, 3],
    [0, 13],
    [11, -9],
  ] as const)
    expect(lamp.isHit(over(x, z)), `${x}, ${z}`).toBe(false);
});

it('is not there for a pointer on something in front of it, or beside its chain', () => {
  expect(lamp.isHit(over(0, 3), 5)).toBe(false);
  expect(lamp.isHit(over(0, 3), 99)).toBe(true);
  const { x, y, z } = lamp['children'].find((part) => part.position.x === 8.2)!.position;
  const aside = new Raycaster(new Vector3(x + 1.2, y - 6, 100), new Vector3(0, 0, -1));
  expect(z).toBeGreaterThan(0);
  expect(lamp.isHit(aside)).toBe(true);
  expect(lamp.isHit(aside, Infinity)).toBe(false);
});
