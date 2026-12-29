import type { BookSize } from '@turner/core';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { type Flap, holdAt } from '../src/binder.ts';
import { apart, solidOf } from '../src/clearance.ts';
import { flickRange, flickSpot } from '../src/flick.ts';
import { CABINET, FOLDER, TRAVEL } from '../src/layout.ts';
import { LARGEST } from '../src/notes.ts';
import { Pile } from '../src/pile.ts';
import { pose, type Spot, spotPose } from '../src/spots.ts';

const plane = pose();
const spot = (): Spot => ({ x: 0, y: 0, z: 0, roll: 0, lean: 0 });
const STEP = 1 / 120;

/** Pairs of notebooks that share space. */
function meetings(spots: ReadonlyMap<number, Spot>, sizeOf: (i: number) => BookSize): string[] {
  const all = [...spots].map(([i, at]) => ({
    i,
    solid: solidOf(spotPose(at, plane, sizeOf(i).height, pose()), sizeOf(i)),
  }));
  return all.flatMap((a, n) =>
    all.slice(n + 1).flatMap((b) => (apart(a.solid, b.solid, 0) ? [] : [`${a.i} and ${b.i}`])),
  );
}

describe('pile', () => {
  const thickness = Array.from(
    { length: 24 },
    (_, i) => LARGEST.thickness * (0.5 + ((i * 7) % 5) / 8),
  );
  const sizeOf = (i: number) => ({ ...LARGEST, thickness: thickness[i]! });
  const look = (pile: Pile) =>
    new Map(
      thickness.flatMap((_, i) => (pile.shows(i) ? [[i, pile.spot(i, spot())] as const] : [])),
    );

  it('lies in order, and none in another', () => {
    const pile = new Pile(thickness);
    expect(pile.ranks[0]).toBe(0);
    expect([...look(pile).keys()]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(meetings(look(pile), sizeOf)).toEqual([]);
  });

  it.each([1, 4, 5, 6, 17, 23])('lays number %i on top without touching any other', (i) => {
    const pile = new Pile(thickness);
    pile.want(i);
    let time = 0;
    for (; pile.step(STEP); time += STEP)
      expect(meetings(look(pile), sizeOf), `${time}`).toEqual([]);
    expect(pile.ranks[0]).toBe(i);
    expect(pile.isFree(i)).toBe(true);
    expect(look(pile).size).toBe(6);
    expect(time).toBeLessThan(0.75);
  });

  it('leaves lines alone that the pointer only passes over, and moves one at a time', () => {
    const pile = new Pile(thickness);
    for (let i = 1; i < 20; i++) {
      pile.want(i);
      for (let t = 0; t < 0.03; t += STEP) pile.step(STEP);
    }
    expect(pile.ranks[0]).toBe(0);
    pile.want(12);
    for (let t = 0; t < 0.2; t += STEP) pile.step(STEP);
    pile.want(3);
    while (pile.step(STEP)) expect(meetings(look(pile), sizeOf)).toEqual([]);
    expect(pile.ranks.slice(0, 3)).toEqual([3, 12, 0]);
  });
});

describe('flicking', () => {
  const sizeOf = () => LARGEST;
  const count = 30;
  it('never has two notebooks in each other', () => {
    for (let focus = 0; focus <= 12; focus += 0.05) {
      const [from, to] = flickRange(count, focus);
      const spots = new Map<number, Spot>();
      for (let i = from; i < to; i++) spots.set(i, flickSpot(i, focus, 0, spot()));
      expect(meetings(spots, sizeOf), `${focus}`).toEqual([]);
    }
  });

  it('draws no more than it has to', () => {
    expect(flickRange(count, 0)).toEqual([0, 12]);
    expect(flickRange(5, 4)).toEqual([0, 5]);
    expect(flickRange(count, 20)).toEqual([15, 30]);
  });
});

describe('a folder that is carried', () => {
  const FLAPS: [Flap, Flap] = [
    { foot: 20, lean: 0.2, x: 0, y: 100, z: CABINET.depth + TRAVEL - 20 },
    { foot: 19.5, lean: 0.1, x: 0, y: 100, z: CABINET.depth + TRAVEL - 19.5 },
  ];
  const TABLE = new Vector3(0, 74, 330);
  const at = (t: number, side = 0) => holdAt(t, FLAPS, TABLE, 'beside', 8, side);

  it('is lifted over the face of its drawer before it goes across', () => {
    for (let t = 0; t <= 1; t += 1 / 200) {
      const { back } = at(t);
      // The face is a little lower than the tabs.
      if (
        back.position.z > CABINET.depth + TRAVEL - 6 &&
        back.position.z < CABINET.depth + TRAVEL + 4
      )
        expect(back.position.y, `${t}`).toBeGreaterThan(100 + FOLDER.back);
    }
  });

  it('starts as it is in the drawer and ends open on the table', () => {
    const start = at(0);
    expect(start.back.position.distanceTo(new Vector3(0, 100, FLAPS[0].z))).toBeCloseTo(0);
    expect(start.angle).toBeCloseTo(0.1);
    const end = at(1);
    expect(end.angle).toBeCloseTo(Math.PI);
    expect(end.depth).toBeCloseTo(0);
    expect(end.back.position.y).toBeLessThan(74.5);
  });

  it('passes another half way without touching it', () => {
    for (let t = 0; t <= 1; t += 1 / 100) {
      const [one, other] = [at(t, 1), at(Math.max(0, Math.min(1, 1.04 - t)), -1)];
      const near = one.back.position.distanceTo(other.back.position);
      if (t > 0.35 && t < 0.65) expect(near, `${t}`).toBeGreaterThan(FOLDER.back);
    }
  });
});
