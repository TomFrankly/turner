import { Spring } from '@turner/scene';
import type { Pose } from '@turner/shelf';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { type Fan, fanOut } from '../src/fan.ts';
import { LARGEST } from '../src/notes.ts';
import {
  arrange,
  departures,
  FLIGHT,
  flightPose,
  type Party,
  thumb,
  tick,
  type Traveller,
} from '../src/flight.ts';
import { CABINET, faceFoot, TRAVEL } from '../src/layout.ts';
import { headsOf, homeAt, leaningOf, MIDDLE, PLACES, standFolders } from '../src/leaning.ts';
import { advance, direct, fanPose, handPose, type Mover, moverPose } from '../src/reach.ts';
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

describe.each(CASES)(
  '$count notebooks in a $shape picture',
  { timeout: 40_000 },
  ({ viewport, count }) => {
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
            const at = handPose(place, frame, 0, hand, step / 40, LARGEST.height, pose());
            const gap = around(solid(at), rest, i);
            if (gap <= AIR) expect.fail(`${gap} around ${i} at ${step / 40} of the way`);
          }
      }
    });

    it('do not touch at any moment while their folder opens or closes', () => {
      // The clock may turn round at any time, so every moment is one of these.
      for (const folder of [0, 6, 11]) {
        const stand = standFolders(
          Array.from({ length: 12 }, (_, i) => (i === folder ? count : 6)),
        );
        const heads = headsOf(stand, folder);
        const its = fanFrame({ cabinet: 0, row: 1, x: 0 }, fan, stand.feet[folder]!);
        const travellers = fan.order.map((k, j) => {
          const leaning = leaningOf(stand, (i) => heads[i]!, folder, MIDDLE, true);
          const home = homeAt(j % PLACES, leaning, ((j % PLACES) * 0.37) % 1, pose());
          home.position.add(new Vector3(0, faceFoot(1), CABINET.depth + TRAVEL));
          const at = fanPose(fan.places[k]!, its, 0, LARGEST.height, pose());
          return { home, fan: at, size: LARGEST };
        });
        const { starts, end, rate } = departures(travellers, its);
        expect(end / rate).toBeLessThan(2.2);
        for (let clock = 0; clock <= end; clock += 1 / 120) {
          const out = travellers.flatMap(({ home, fan: at }, j) => {
            const t = Math.min(1, Math.max(0, (clock - starts[j]!) / FLIGHT));
            return t > 0 || j < PLACES ? [solid(flightPose(home, at, its, t, pose()))] : [];
          });
          const gap = least(out);
          if (gap <= 0.02) expect.fail(`${gap} at ${clock} of ${end} from folder ${folder}`);
        }
      }
    });

    it('do not touch when one is exchanged for another, or either changes its mind', () => {
      const at = heldBefore(
        standpoint(fanView(frame, fan, viewport), pose()),
        LARGEST,
        viewport.width / viewport.height,
      );
      const pairs = fan.places.flatMap((_, i) => fan.places.map((__, j) => [i, j] as const));
      const some = pairs
        .filter(([i, j]) => i !== j)
        .filter((_, n, all) => n % Math.ceil(all.length / 10) === 0);
      for (const [i, j] of some)
        for (const turn of [Infinity, 0.3, 0.6, 0.9]) {
          const movers = fan.places.map((place): Mover => ({
            place,
            size: LARGEST,
            drawn: new Spring(0),
            hand: null,
          }));
          const [a, b] = [movers[i]!, movers[j]!];
          a.hand = { at, share: 1, way: 0, out: false };
          b.hand = { at, share: 0, way: 0, out: true };
          let time = 0;
          for (; time < 4; time += 1 / 60) {
            if (time > turn) b.hand.out = false;
            direct(movers, frame);
            for (const mover of movers) advance(mover, 1 / 60);
            const solids = movers.map((mover) => solid(moverPose(mover, frame, pose())));
            const gap = Math.min(around(solids[i]!, solids, i), around(solids[j]!, solids, j));
            if (gap <= 0.1) expect.fail(`${gap} between ${i} and ${j} at ${time}`);
            if (a.hand.share === 0 && b.hand.share === (b.hand.out ? 1 : 0)) break;
          }
          expect(time).toBeLessThan(turn === Infinity ? 1.45 : 2.6);
        }
    });

    it('is in the hand within 0.9 s', () => {
      const at = heldBefore(standpoint(fanView(frame, fan, viewport), pose()), LARGEST, 1.7);
      for (const place of fan.places) {
        const one: Mover = { place, size: LARGEST, drawn: new Spring(0), hand: null };
        one.hand = { at, share: 0, way: 0, out: true };
        let time = 0;
        for (; one.hand.share < 1 && time < 3; time += 1 / 60) {
          direct([one], frame);
          advance(one, 1 / 60);
        }
        expect(time).toBeLessThan(0.9);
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
  },
);

describe('switching folders', () => {
  /** The notebooks of a folder, in it and out of it, wherever the thumb parts the drawer. */
  function party(counts: number[], folder: number, aspect: number) {
    const stand = standFolders(counts);
    const fan = fanOut(counts[folder]!, aspect);
    const frame = fanFrame({ cabinet: 0, row: 1, x: 0 }, fan, stand.feet[folder]!);
    let travellers: Traveller[] = [];
    const its: Party & { folder: number } = {
      folder,
      departures: { starts: [], end: 0, rate: 1, ways: [] },
      clock: 0,
      way: 0,
      wish: -1,
      wait: Infinity,
    };
    const part = (gap: number) => {
      const heads = headsOf(stand, gap);
      travellers = fan.order.map((k, j) => {
        const leaning = leaningOf(stand, (i) => heads[i]!, folder, MIDDLE, folder === gap);
        const home = homeAt(j % PLACES, leaning, ((j % PLACES) * 0.37) % 1, pose());
        home.position.add(new Vector3(0, faceFoot(1), CABINET.depth + TRAVEL));
        const at = fanPose(fan.places[k]!, frame, 0, LARGEST.height, pose());
        return { home, fan: at, size: LARGEST };
      });
      const { clock, departures: before } = its;
      const between = clock > 0 && clock < before.end;
      its.departures = departures(travellers, frame, between ? before : undefined);
      if (clock && !between) its.clock = its.departures.end;
    };
    const solids = () =>
      travellers.flatMap(({ home, fan: at }, j) => {
        const start = its.departures.starts[j]!;
        const t = Math.min(1, Math.max(0, (its.clock - start) / FLIGHT));
        return t > 0 || j < PLACES ? [solid(flightPose(home, at, frame, t, pose()))] : [];
      });
    return { its, part, solids };
  }

  const SWITCHES = [
    { counts: [9, 9, 6, 4, 6, 6, 6, 9], from: 0, to: 1, last: 7 },
    { counts: [9, 9, 6, 4, 6, 6, 6, 9], from: 1, to: 0, last: 3 },
    { counts: [6, 6, 9, 9, 6, 6, 1, 6], from: 3, to: 2, last: 6 },
    { counts: [1, 1, 6, 9, 6, 24, 6, 6], from: 1, to: 0, last: 5 },
    { counts: [6, 24, 6, 6, 6, 9, 6, 6], from: 1, to: 5, last: 2 },
    { counts: [6, 6, 13, 6, 6, 6, 6, 5], from: 7, to: 2, last: 0 },
  ];
  const cases = Object.entries(SHAPES).flatMap(([shape, { width, height }]) =>
    SWITCHES.map((one) => ({ ...one, shape, aspect: width / height })),
  );

  it.each(cases)(
    'has no notebooks of $from and $to meet in a $shape picture, whatever is chosen meanwhile',
    { timeout: 60_000 },
    ({ counts, from, to, last, aspect }) => {
      // When something else is chosen, as a share of the switch, and what.
      const second = [null, 0.15, 0.4, 0.6, 0.85].flatMap((when) =>
        when === null ? [{ when: 9, then: to }] : [from, last].map((then) => ({ when, then })),
      );
      let whole = 0;
      for (const { when, then } of second) {
        const all = counts.map((_, i) => party(counts, i, aspect));
        const old = all[from]!;
        old.part(from);
        Object.assign(old.its, { clock: old.its.departures.end, way: 1, wish: 1, wait: 0 });
        let gap: number | null = null;
        let haste = 1;
        const go = (folder: number) => {
          const out = all.filter(({ its: { clock } }, i) => clock > 0 || i === folder);
          const moved = thumb(
            out.map(({ its }) => its),
            gap,
          );
          const wish = (its: Party) => (its === all[folder]!.its ? 1 : -1);
          if (moved.free.every((its) => its.wish === wish(its) && its.wait < Infinity)) return;
          if (gap !== moved.gap) for (const one of all) one.part(moved.gap);
          gap = moved.gap;
          for (const its of moved.free) its.wish = wish(its);
          haste = arrange(moved.free);
        };
        let chosen = to;
        let time = 0;
        const done = () =>
          all.every(({ its: { clock, departures: plan } }, i) =>
            i === chosen ? clock > 0 && clock === plan.end : clock === 0,
          );
        for (; time < 6 && !done(); time += 1 / 60) {
          if (time > when * whole) chosen = then;
          go(chosen);
          const groups = all.map(({ solids }) => solids());
          for (const [i, group] of groups.entries()) {
            if (!all[i]!.its.clock) continue;
            for (const [j, other] of groups.entries()) {
              const gap =
                i === j ? least(group) : Math.min(...group.map((one) => around(one, other, -1)));
              if (gap <= 0.02)
                expect.fail(`${gap} between ${i} and ${j} at ${time}, ${then} chosen at ${when}`);
            }
          }
          for (const { its } of all) tick(its, haste / 60);
        }
        expect(time).toBeLessThan(6);
        if (whole) continue;
        whole = time;
        const { end, rate } = all[to]!.its.departures;
        // As long as the opening alone, or little longer than that.
        expect(whole).toBeLessThan((end / rate) * 1.25 + 0.05);
      }
    },
  );
});
