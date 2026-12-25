import { FEEL } from '@turner/paper';
import { afterEach, describe, expect, it } from 'vitest';
import type { FlyingLeaf } from '../src/flying-leaf.ts';
import { Rig, type Frame, type Path } from './feel.ts';

// Wherever the hand goes, the page stays bound: it is the hand that gives way.

type Place = readonly [x: number, z: number];

const ease = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** From one place on the pages to the next, `duration` s each. */
const via =
  (duration: number, ...places: Place[]): Path =>
  (time) => {
    let [x, z] = places[0]!;
    places.slice(1).forEach((place, i) => {
      const s = ease((time - 0.1 - i * duration) / duration);
      x += (place[0] - x) * s;
      z += (place[1] - z) * s;
    });
    return { x, y: 1.6, z };
  };

/** Judges the drawn leaf over a whole drag. */
function strainOf(rig: Rig, path: Path, duration: number) {
  const worst = { skew: 0, overhang: 0, depth: 0, unbound: 0, stretch: 0 };
  const see = (leaf: FlyingLeaf) => {
    if (leaf['weight'] < 1) return;
    const { sheet } = leaf;
    const { columns, rows, positions: p } = leaf['surface'];
    const { support, spineX, spineY } = sheet.solver;
    const { pageWidth, pageHeight } = leaf['dimensions'];
    const half = pageHeight / 2;
    for (let i = 0; i < p.length; i += 3) {
      const c = (i / 3) % columns;
      const [x, y, z] = [p[i]!, p[i + 1]!, p[i + 2]!];
      const bound = i - 3 * c;
      const along = (c / (columns - 1)) * pageWidth;
      if (c === 0) worst.unbound = Math.max(worst.unbound, Math.hypot(x - spineX, y - spineY));
      if (along > 0.6 && along < 2) {
        worst.skew = Math.max(worst.skew, Math.abs(z - p[bound + 2]!) / along);
        worst.overhang = Math.max(worst.overhang, Math.abs(z) - half);
      }
      // Next to the steep wall of the gutter a height says little about depth.
      const ground = support.heightAt(x, z);
      if (along > 3 && Math.abs(x - spineX) > 3 && Math.abs(z) < half - 0.05 && ground > 0.1)
        worst.depth = Math.max(worst.depth, ground - y);
    }
    // How much the simulated paper gives in the first two centimetres.
    const q = sheet.positions;
    const width = pageWidth / (sheet.columns - 1);
    for (let r = 0; r < sheet.rows; r++)
      for (let c = 1; c * width <= 2.2; c++) {
        const i = 3 * (r * sheet.columns + c);
        const length = Math.hypot(q[i]! - q[i - 3]!, q[i + 1]! - q[i - 2]!, q[i + 2]! - q[i - 1]!);
        worst.stretch = Math.max(worst.stretch, length / width - 1);
      }
    expect(rows).toBeGreaterThan(0);
  };
  const frames = rig.play({ duration, path, each: see });
  expect(frames.length).toBeGreaterThan(10);
  return { worst, end: frames.at(-1)! };
}

const HEAD: Place = [13.3, -9.7];
const FOOT: Place = [13.3, 9.7];
const MIDDLE: Place = [13.3, 0];

describe('a page pulled', () => {
  it.each<[string, Path, number, number?]>([
    ['by its corner to the middle of the other page', via(0.9, HEAD, [-8.8, -0.8]), 2],
    ['by its corner to the far end', via(0.9, HEAD, [-6, 9]), 2],
    ['by the lower corner upwards', via(0.9, FOOT, [-8, -6]), 2],
    ['by its corner along its own side', via(0.9, HEAD, [9, 5]), 2],
    ['far beyond the other fore-edge', via(0.6, MIDDLE, [-30, 0]), 1.6],
    ['away from the spine', via(0.6, MIDDLE, [30, 0]), 1.6],
    ['past the head', via(0.6, HEAD, [0, -25]), 1.6],
    ['past the foot', via(0.6, MIDDLE, [2, 25]), 1.6],
    ['by its middle, past the foot', via(0.6, [8, -5], [0, 20]), 1.6],
    ['to and fro in a flash', via(0.12, HEAD, [-13, 8], [13, 9], [-12, -9], [3, 12]), 1],
    ['near the front of the book', via(0.9, HEAD, [-8.8, -0.8]), 2, 1],
    ['near the back of the book', via(0.9, [-13.3, -9.7], [8.8, -0.8]), 2, 187],
    ['early in the book', via(0.9, HEAD, [-8.8, -0.8]), 2, 19],
    [
      'round and round',
      (t) => {
        const angle = 6 * Math.max(0, t - 0.1);
        return { x: 13 * Math.cos(angle), y: 1.6, z: -9 * Math.cos(angle) };
      },
      2.5,
    ],
  ])('%s stays in the gutter and on top of the pages', (_, path, duration, leavesTurned = 94) => {
    const rig = new Rig({ display: 60, mouse: 125, leavesTurned });
    const { worst } = strainOf(rig, path, duration);
    expect(worst.unbound).toBeLessThan(1e-3);
    expect(worst.skew).toBeLessThan(0.2);
    expect(worst.overhang).toBeLessThan(0.12);
    expect(worst.stretch).toBeLessThan(0.3);
    expect(worst.depth).toBeLessThan(0.005);
  });

  it('lets the pointer go on alone', () => {
    const rig = new Rig({ display: 60, mouse: 125 });
    const { end } = strainOf(rig, via(0.9, HEAD, [-8.8, -0.8]), 2);
    expect(end.held.distanceTo(end.target)).toBeGreaterThan(3);
  });
});

describe('a bent page let go', () => {
  const { unbending } = FEEL;
  afterEach(() => {
    FEEL.unbending = unbending;
  });

  /** Angle between the page at a quarter of its width and at the fore-edge, summed over its height, degrees. */
  function bendOf(leaf: FlyingLeaf): number {
    const { columns, rows, positions: p } = leaf.sheet;
    const slope = (r: number, c: number) => {
      const i = 3 * (r * columns + c);
      return [p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!] as const;
    };
    let sum = 0;
    for (let r = 0; r < rows; r++) {
      const [ax, ay] = slope(r, columns >> 2);
      const [bx, by] = slope(r, columns - 1);
      sum += Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
    }
    return ((sum / rows) * 180) / Math.PI;
  }

  function letGo(...places: Place[]) {
    const rig = new Rig({ display: 120, mouse: 500 });
    const still = via(0.6, ...places);
    const bends: number[] = [];
    const frames = rig.play({
      duration: 4,
      path: (time) => (time > 1.4 ? null : still(time)),
      each: (leaf) => bends.push(bendOf(leaf)),
    });
    const from = frames.findLastIndex((frame) => frame.grabbed);
    const since = (i: number) => frames[i]!.time - frames[from]!.time;
    const speed = (a: Frame, b: Frame) => {
      let most = 0;
      // The last five points are on the fore-edge.
      for (let k = a.points.length - 15; k < a.points.length; k += 3) {
        const moved = [0, 1, 2].map((q) => b.points[k + q]! - a.points[k + q]!);
        most = Math.max(most, Math.hypot(...moved) / (b.time - a.time));
      }
      return most;
    };
    const speeds = frames.slice(from, -1).map((frame, i) => speed(frame, frames[from + i + 1]!));
    const early = speeds.filter((_, i) => since(from + i) < 0.4);
    return {
      half: since(bends.findIndex((bend, i) => i > from && bend < bends[from]! / 2)),
      landing: since(frames.length - 1),
      peak: Math.max(...early),
      jump: Math.max(...early.slice(1).map((v, i) => Math.abs(v - early[i]!))),
    };
  }

  const poses: [string, Place[], number][] = [
    ['folded back', [FOOT, [3, 6]], 0.65],
    ['pressed over its own side', [MIDDLE, [4, 0]], 0.68],
    ['pressed over the other side', [MIDDLE, [-5, 0]], 0.98],
    [
      'held half-way down',
      [
        [13.3, 4],
        [-8, 4],
      ],
      0.7,
    ],
    [
      'upright',
      [
        [13.3, 3],
        [0, 3],
      ],
      1.3,
    ],
  ];

  it.each(poses)('unbends gradually, %s', (_, places, landing) => {
    const page = letGo(...places);
    expect(page.half).toBeGreaterThan(0.08);
    expect(page.half).toBeLessThan(0.2);
    // Speeds of the fore-edge in cm/s, the change from one frame to the next, at 120 Hz.
    expect(page.peak).toBeLessThan(120);
    expect(page.jump).toBeLessThan(50);
    expect(page.landing).toBeLessThan(landing);
  });

  it('springs straight if it is asked to', () => {
    FEEL.unbending = 0;
    const page = letGo(MIDDLE, [4, 0]);
    expect(page.half).toBeLessThan(0.06);
    expect(page.peak).toBeGreaterThan(150);
  });

  it('is no slower when thrown', () => {
    const landing = () => {
      const rig = new Rig({ display: 120, mouse: 500 });
      const thrown: Path = (time) =>
        time > 0.35 ? null : { x: 13.3 - 18 * (time / 0.35), y: 1.6, z: 0 };
      const frames = rig.play({ duration: 3, path: thrown });
      return frames.at(-1)!.time;
    };
    const time = landing();
    FEEL.unbending = 0;
    expect(time - landing()).toBeLessThan(0.03);
  });
});
