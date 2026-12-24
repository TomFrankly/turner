import { Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { hingeAngle, pagePoint } from '../src/drag-mapping.ts';

const eyes = [new Vector3(0, 46, 27), new Vector3(0, 60, 1), new Vector3(-10, 30, 40)];
const through = (eye: Vector3, point: Vector3) =>
  new Ray(eye.clone(), point.clone().sub(eye).normalize());

describe('pagePoint', () => {
  it.each(eyes)('starts and ends under the pointer, seen from %o', (eye) => {
    const out = new Vector3();
    for (const x of [-12, 12]) {
      const y = x < 0 ? 1 : 2.4;
      const grabbed = new Vector3(x, y, 6);
      pagePoint(through(eye, grabbed), 0, 12, 1, 2.4, out);
      expect(out.distanceTo(grabbed)).toBeLessThan(0.5);
    }
  });

  it('lifts the page over the gutter without jumps', () => {
    const out = new Vector3();
    const previous = new Vector3();
    let highest = 0;
    for (let x = 14; x >= -14; x -= 0.25) {
      pagePoint(through(eyes[0]!, new Vector3(x, 2, 6)), 0, 12, 2, 2, out);
      if (x < 14) expect(out.distanceTo(previous)).toBeLessThan(1);
      expect(Math.abs(out.x)).toBeLessThan(12.7);
      highest = Math.max(highest, out.y);
      previous.copy(out);
    }
    expect(highest).toBeGreaterThan(7);
  });
});

it('hingeAngle finds the point on the arc under the pointer', () => {
  for (const eye of eyes) {
    for (const angle of [0.1, 0.8, 1.6, 2.4, 3]) {
      const point = new Vector3(1 + 13 * Math.cos(angle), 3 + 13 * Math.sin(angle), 4);
      expect(hingeAngle(through(eye, point), 1, 3, 13, 4, 0, Math.PI)).toBeCloseTo(angle, 2);
    }
  }
});
