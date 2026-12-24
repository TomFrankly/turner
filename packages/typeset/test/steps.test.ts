import { expect, it } from 'vitest';
import { createTypesetter } from '../src/index.ts';
import { loadBundledFont } from '../src/node.ts';
import { fixture } from './fixture.ts';

it('gives the same layout in steps as at once, however two layouts are interleaved', async () => {
  const typesetter = await createTypesetter({ loadFont: loadBundledFont });
  const whole = JSON.stringify(typesetter.layout(fixture));
  const [one, two] = [typesetter.layoutSteps(fixture), typesetter.layoutSteps(fixture)];
  let steps = 0;
  let first = one.next();
  let second = two.next();
  for (; !first.done || !second.done; steps++) {
    if (!first.done) first = one.next();
    if (!second.done) second = two.next();
  }
  expect(steps).toBeGreaterThan(1000);
  expect(JSON.stringify(first.value)).toBe(whole);
  expect(JSON.stringify(second.value)).toBe(whole);
});
