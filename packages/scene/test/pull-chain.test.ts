import { Vector3 } from 'three';
import { expect, test } from 'vitest';
import { BankersLamp, CLACK } from '../src/BankersLamp.ts';

const FRAME = 1 / 60;
const newLamp = () =>
  new BankersLamp({
    beam: { from: new Vector3(0, 60, 0), to: new Vector3(0, 0, 20), near: 10, far: 100 },
    shadowMap: 64,
  });
/** Goes on until there is nothing new, and tells how long that took. */
const settle = (lamp: BankersLamp) => {
  let time = 0;
  while (lamp.step(FRAME) && time < 5) time += FRAME;
  return time;
};

test('the light changes when the switch clacks, though what is wanted is known at once', () => {
  const lamp = newLamp();
  const chain = lamp.children.find((part) => part.position.x === 8.2)!;
  const { y } = chain.position;
  lamp.switch(false);
  expect(lamp.on).toBe(false);
  let lowest = y;
  for (let time = FRAME; time < CLACK; time += FRAME) {
    expect(lamp.step(FRAME)).toBe(true);
    expect(lamp.level).toBe(1);
    lowest = Math.min(lowest, chain.position.y);
  }
  expect(lowest).toBeCloseTo(y - 1.1, 5);
  const rest = settle(lamp);
  expect(rest).toBeGreaterThan(0.1);
  expect(rest).toBeLessThan(0.5);
  expect([lamp.level, lamp.light.intensity, chain.position.y]).toEqual([0, 0, y]);
  expect(lamp.step(FRAME)).toBe(false);
});

test('however quickly it is pulled again, it ends as it was last asked to', () => {
  for (const clicks of [2, 3, 4, 5])
    for (const between of [1, 7, 22]) {
      const lamp = newLamp();
      for (let i = 0; i < clicks; i++) {
        lamp.switch(!lamp.on);
        for (let n = 0; n < between; n++) lamp.step(FRAME);
      }
      settle(lamp);
      expect(lamp.on).toBe(clicks % 2 === 0);
      expect(lamp.level).toBe(clicks % 2 === 0 ? 1 : 0);
    }
});

test('it can be changed at once, also while the chain is being pulled', () => {
  const lamp = newLamp();
  lamp.switch(false);
  lamp.step(FRAME);
  lamp.switch(true, { immediate: true });
  expect([lamp.on, lamp.level, lamp.step(FRAME)]).toEqual([true, 1, false]);
  lamp.switch(false, { immediate: true });
  expect([lamp.on, lamp.level, lamp.step(FRAME)]).toEqual([false, 0, false]);
});
