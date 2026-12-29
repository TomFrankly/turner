import { type Pose } from '@turner/shelf';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { type Fan, fanOut } from '../src/fan.ts';
import { LARGEST } from '../src/notes.ts';
import { fanPose, towardHand } from '../src/reach.ts';
import { fanFrame, fanOverflow, fanView, heldBefore, standpoint } from '../src/views.ts';

const SHAPES = {
  wide: { width: 900, height: 520 },
  phone: { width: 390, height: 624 },
  'tall phone': { width: 390, height: 844 },
};
const COUNTS = [1, 2, 3, 5, 8, 13, 24, 40];
const CASES = Object.entries(SHAPES).flatMap(([shape, viewport]) =>
  COUNTS.map((count) => ({ shape, viewport, count })),
);
const STAGES = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];

const pose = (): Pose => ({ position: new Vector3(), quaternion: new Quaternion() });

function lay(count: number, { width, height }: { width: number; height: number }) {
  const fan = fanOut(count, width / height);
  return { fan, frame: fanFrame({ cabinet: 0, row: 1, x: 0 }, fan, 30) };
}

/** A box around the thickest notebook: its middle, and its half sides as vectors. */
interface Solid {
  middle: Vector3;
  sides: Vector3[];
}

function solid({ position, quaternion }: Pose): Solid {
  const { width, height, thickness } = LARGEST;
  const sides = [
    new Vector3(thickness / 2, 0, 0),
    new Vector3(0, height / 2, 0),
    new Vector3(0, 0, width / 2),
  ].map((side) => side.applyQuaternion(quaternion));
  return { middle: position.clone().add(sides[1]!), sides };
}

const axis = new Vector3();
const apart = new Vector3();

/** Widest gap between two boxes along any axis that can part them, cm; negative if they share space. */
function clearance(a: Solid, b: Solid): number {
  let widest = -Infinity;
  apart.subVectors(b.middle, a.middle);
  const along = () => {
    if (axis.lengthSq() < 1e-6) return;
    axis.normalize();
    const extent = [...a.sides, ...b.sides].reduce(
      (sum, side) => sum + Math.abs(side.dot(axis)),
      0,
    );
    widest = Math.max(widest, Math.abs(apart.dot(axis)) - extent);
  };
  for (const side of [...a.sides, ...b.sides]) {
    axis.copy(side);
    along();
  }
  for (const one of a.sides)
    for (const other of b.sides) {
      axis.crossVectors(one, other);
      along();
    }
  return widest;
}

const standing = ({ places }: Fan, frame: Pose, drawn: (i: number) => number): Solid[] =>
  places.map((place, i) => solid(fanPose(place, frame, drawn(i), LARGEST.height, pose())));

/** Least clearance between one notebook and all others. */
const around = (one: Solid, solids: Solid[], but: number): number =>
  Math.min(Infinity, ...solids.map((other, i) => (i === but ? Infinity : clearance(one, other))));

const least = (solids: Solid[]): number =>
  Math.min(Infinity, ...solids.map((one, i) => around(one, solids.slice(i + 1), -1)));

/** Air that is left between notebooks at the least, cm. */
const AIR = 0.2;

describe('clearance', () => {
  it('is the gap between boxes, and negative where they meet', () => {
    const at = (x: number) =>
      solid({ position: new Vector3(x, 0, 0), quaternion: new Quaternion() });
    expect(clearance(at(0), at(LARGEST.thickness + 1))).toBeCloseTo(1);
    expect(clearance(at(0), at(LARGEST.thickness - 0.3))).toBeCloseTo(-0.3);
  });
});

describe.each(CASES)('$count notebooks in a $shape picture', ({ viewport, count }) => {
  const { fan, frame } = lay(count, viewport);

  it('do not touch at rest', () => {
    expect(least(standing(fan, frame, () => 0))).toBeGreaterThan(AIR);
  });

  it('do not touch while any of them is drawn up or let down', () => {
    const rest = standing(fan, frame, () => 0);
    for (const [i, place] of fan.places.entries())
      for (const stage of STAGES) {
        const one = solid(fanPose(place, frame, stage, LARGEST.height, pose()));
        expect(around(one, rest, i)).toBeGreaterThan(AIR);
      }
  });

  it('do not touch when the pointer runs over them and several are on their way', () => {
    // Any two of them, each at any stage.
    for (const [i, a] of fan.places.entries())
      for (const b of fan.places.slice(i + 1))
        for (const one of STAGES)
          for (const other of STAGES) {
            const solids = [
              solid(fanPose(a, frame, one, LARGEST.height, pose())),
              solid(fanPose(b, frame, other, LARGEST.height, pose())),
            ] as const;
            const gap = clearance(...solids);
            if (gap <= AIR) expect.fail(`${gap} between ${i} at ${one} and another at ${other}`);
          }
  });

  it('do not touch when one goes to the hand and back', () => {
    const rest = standing(fan, frame, () => 0);
    for (const scroll of [0, fanOverflow(fan, viewport)]) {
      const eye = standpoint(fanView(frame, fan, viewport, scroll), pose());
      const hand = heldBefore(eye, LARGEST, viewport.width / viewport.height);
      for (const [i, place] of fan.places.entries())
        for (let step = 0; step <= 40; step++) {
          const from = fanPose(place, frame, 0.93, LARGEST.height, pose());
          const gap = around(solid(towardHand(from, hand, frame, step / 40)), rest, i);
          if (gap <= AIR) expect.fail(`${gap} around ${i} at ${step / 40} of the way`);
        }
    }
  });

  it('show their whole front when drawn up', () => {
    const { places } = fan;
    const back = new Matrix4().compose(frame.position, frame.quaternion, new Vector3(1, 1, 1));
    back.invert();
    const flat = (i: number, drawn: number) => {
      const { middle, sides } = solid(fanPose(places[i]!, frame, drawn, LARGEST.height, pose()));
      const at = middle.applyMatrix4(back);
      const [up, across] = [sides[1]!, sides[2]!].map((side) => side.transformDirection(back));
      const [h, w] = [LARGEST.height / 2, LARGEST.width / 2];
      return {
        at,
        x: Math.abs(up!.x) * h + Math.abs(across!.x) * w,
        y: Math.abs(up!.y) * h + Math.abs(across!.y) * w,
      };
    };
    for (const i of places.keys()) {
      const one = flat(i, 1);
      for (const j of places.keys()) {
        const other = flat(j, 0);
        if (
          j === i ||
          other.at.z < one.at.z + 0.1 ||
          Math.abs(other.at.x - one.at.x) >= other.x + one.x
        )
          continue;
        expect(one.at.y - one.y).toBeGreaterThan(other.at.y + other.y);
      }
    }
  });
});
