import { describe, expect, it } from 'vitest';
import { Pace } from '../src/pace.ts';

describe('Pace', () => {
  it('goes on from where things were after a single long frame', () => {
    const pace = new Pace();
    for (let i = 0; i < 30; i++) expect(pace.step(1 / 60)).toBeCloseTo(1 / 60);
    expect(pace.step(0.8)).toBeLessThan(0.035);
    expect(pace.step(1 / 60)).toBeCloseTo(1 / 60);
  });

  it('keeps time where every frame is slow, up to a point', () => {
    const pace = new Pace();
    for (let i = 0; i < 30; i++) pace.step(0.08);
    expect(pace.step(0.08)).toBeCloseTo(0.08);
    for (let i = 0; i < 30; i++) pace.step(2);
    expect(pace.step(2)).toBeCloseTo(0.1);
  });
});
