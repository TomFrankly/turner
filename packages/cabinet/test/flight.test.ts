import type { Pose } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { apart, type Solid, solidOf } from '../src/clearance.ts';
import { flickFrame, flickRange, flickSpot } from '../src/flick.ts';
import {
  arrange,
  cover,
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
import { LARGEST } from '../src/notes.ts';
import { handPose, pose, type Spot, spotPose } from '../src/spots.ts';
import { flickView, heldBefore, standpoint } from '../src/views.ts';

const SLOT = { cabinet: 0, row: 1, x: 0 };
const OUT = CABINET.depth + TRAVEL;
const spot = (): Spot => ({ x: 0, y: 0, z: 0, roll: 0, lean: 0 });

describe('clearance', () => {
  it('tells boxes that are apart from those that meet', () => {
    const at = (x: number): Solid =>
      solidOf({ position: new Vector3(x, 0, 0), quaternion: new Quaternion() }, LARGEST);
    expect(apart(at(0), at(LARGEST.thickness + 1), 0.9)).toBe(true);
    expect(apart(at(0), at(LARGEST.thickness + 1), 1.1)).toBe(false);
    expect(apart(at(0), at(LARGEST.thickness - 0.3), 0)).toBe(false);
  });
});

describe('one that is flicked to', () => {
  const VIEWS = { wide: { width: 900, height: 520 }, phone: { width: 390, height: 844 } };
  it.each(Object.entries(VIEWS))(
    'goes to the hand clear of all others in a %s picture',
    (_, viewport) => {
      const frame = flickFrame(SLOT, 20, OUT);
      const eye = standpoint(flickView(frame, viewport), pose());
      const hand = heldBefore(eye, LARGEST, viewport.width / viewport.height);
      const at = (k: number, focus: number) =>
        spotPose(flickSpot(k, focus, 0, spot()), frame, LARGEST.height, pose());
      for (const focus of [0, 1, 7, 23]) {
        const [from, to] = flickRange(24, focus);
        const others = Array.from({ length: to - from }, (__, i) => from + i)
          .filter((k) => k !== focus)
          .map((k) => solidOf(at(k, focus), LARGEST));
        for (let share = 0; share <= 1; share += 1 / 100) {
          const its = solidOf(handPose(at(focus, focus), frame, 6, hand, share, pose()), LARGEST);
          // What lies tipped before the drawer is far below the hand.
          expect(
            others.every((other) => apart(its, other, 0)),
            `${focus} at ${share}`,
          ).toBe(true);
        }
      }
    },
  );
});

describe('those that have no place in their folder', () => {
  it.each([
    { width: 900, height: 520 },
    { width: 390, height: 844 },
  ])('are hidden by the one before them when they come and go, %o', (viewport) => {
    const frame = flickFrame(SLOT, 20, OUT);
    const eye = standpoint(flickView(frame, viewport), pose());
    const toEye = eye.quaternion.clone().invert();
    /** What a notebook covers of the picture, at a distance of 1. */
    const outline = ({ position, quaternion }: Pose) => {
      const corners = [-1, 1].flatMap((x) =>
        [-1, 1].map((y) => {
          const at = new Vector3((x * LARGEST.width) / 2, (y * LARGEST.height) / 2, 0);
          at.applyQuaternion(quaternion).add(position).sub(eye.position).applyQuaternion(toEye);
          return [at.x / -at.z, at.y / -at.z] as const;
        }),
      );
      const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
      return [-Math.min(...xs), Math.max(...xs), -Math.min(...ys), Math.max(...ys)];
    };
    /** A millimetre or two where they stand. */
    const SLIVER = 0.2 / eye.position.distanceTo(frame.position);
    const place = (k: number) =>
      spotPose(flickSpot(k, 0, 0, spot()), frame, LARGEST.height, pose());
    for (let k = 1; k < flickRange(24, 0)[1]; k++) {
      const before = outline(place(k - 1));
      const its = outline(cover(place(k), place(k - 1), eye.position, pose()));
      for (const [side, reach] of its.entries())
        expect(reach, `side ${side} of ${k}`).toBeLessThan(before[side]! + SLIVER);
    }
  });
});

describe('switching folders', () => {
  /** The notebooks of a folder, in it and out of it, wherever the thumb parts the drawer. */
  function party(counts: number[], folder: number) {
    const stand = standFolders(counts);
    const frame = flickFrame(SLOT, stand.feet[folder]!, OUT);
    const count = flickRange(counts[folder]!, 0)[1];
    const eye = standpoint(flickView(frame, { width: 900, height: 520 }), pose()).position;
    let travellers: Traveller[] = [];
    const its: Party & { folder: number } = {
      folder,
      departures: { starts: [], seen: 0, end: 0, rate: 1, ways: [] },
      clock: 0,
      way: 0,
      wish: -1,
      wait: Infinity,
    };
    const part = (gap: number) => {
      const heads = headsOf(stand, gap);
      travellers = Array.from({ length: count }, (_, j) => {
        const leaning = leaningOf(stand, (i) => heads[i]!, folder, MIDDLE, folder === gap ? 1 : 0);
        const home = homeAt(leaning, 0.37, pose());
        home.position.add(new Vector3(0, faceFoot(1), CABINET.depth + TRAVEL));
        const there = spotPose(flickSpot(j, 0, 0, spot()), frame, LARGEST.height, pose());
        if (j < PLACES) return { home, there, size: LARGEST };
        const last = spotPose(flickSpot(j - 1, 0, 0, spot()), frame, LARGEST.height, pose());
        return { home: cover(there, last, eye, pose()), there, size: LARGEST, follows: true };
      });
      const { clock, departures: before } = its;
      const between = clock > 0 && clock < before.end;
      its.departures = departures(travellers, frame, between ? before : undefined);
      if (clock && !between) its.clock = its.departures.end;
    };
    const solids = () =>
      travellers.flatMap(({ home, there, follows }, j) => {
        const start = its.departures.starts[j]!;
        const t = Math.min(1, Math.max(0, (its.clock - start) / FLIGHT));
        return j < PLACES || t > its.departures.seen
          ? [
              solidOf(
                flightPose(
                  home,
                  there,
                  frame,
                  t,
                  pose(),
                  follows ? its.departures.seen : undefined,
                ),
                LARGEST,
              ),
            ]
          : [];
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
  it.each(SWITCHES)(
    'has no notebooks of $from and $to meet, whatever is chosen meanwhile',
    { timeout: 60_000 },
    ({ counts, from, to, last }) => {
      // When something else is chosen, as a share of the switch, and what.
      const second = [null, 0.15, 0.4, 0.6, 0.85].flatMap((when) =>
        when === null ? [{ when: 9, then: to }] : [from, last].map((then) => ({ when, then })),
      );
      let whole = 0;
      for (const { when, then } of second) {
        const all = counts.map((_, i) => party(counts, i));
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
              const met = group.some((a, n) =>
                other.some((b, m) => (i !== j || m > n) && !apart(a, b, 0.02)),
              );
              if (met) expect.fail(`between ${i} and ${j} at ${time}, ${then} chosen at ${when}`);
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
