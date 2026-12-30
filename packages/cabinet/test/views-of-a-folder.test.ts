import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { type Flap, type Hold, holdAt, pileFrame } from '../src/binder.ts';
import { apart, type Solid, solidOf } from '../src/clearance.ts';
import { flickRange, flickSpot } from '../src/flick.ts';
import { Float } from '../src/float.ts';
import { CABINET, FACE, faceFoot, FOLDER, type Slot, TRAVEL } from '../src/layout.ts';
import { FOOT, headsOf, leaningOf, standFolders } from '../src/leaning.ts';
import { LARGEST } from '../src/notes.ts';
import { Pile } from '../src/pile.ts';
import { FACING, liftPose, pose, type Spot, spotPose, underPose } from '../src/spots.ts';
import {
  drawerView,
  farEdge,
  hangingAt,
  hangingView,
  heldBefore,
  listIn,
  standpoint,
} from '../src/views.ts';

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

  const chosen = (['beside', 'below'] as const).flatMap((list) =>
    [1, 4, 5, 6, 17, 23].map((i) => [i, list] as const),
  );
  it.each(chosen)('lays number %i on top without touching any other, list %s', (i, list) => {
    const pile = new Pile(thickness);
    pile.list = list;
    pile.want(i);
    let time = 0;
    for (; pile.step(STEP); time += STEP)
      expect(meetings(look(pile), sizeOf), `${time}`).toEqual([]);
    expect(pile.ranks[0]).toBe(i);
    expect(pile.isFree(i)).toBe(true);
    expect(look(pile).size).toBe(6);
    expect(time).toBeLessThan(0.9);
  });

  it('leaves lines alone that the pointer only passes over, and moves one at a time', () => {
    const pile = new Pile(thickness);
    for (let i = 1; i < 20; i++) {
      pile.want(i);
      for (let t = 0; t < 0.03; t += STEP) pile.step(STEP);
    }
    expect(pile.ranks[0]).toBe(0);
    pile.want(12);
    for (let t = 0; t < 0.35; t += STEP) pile.step(STEP);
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

describe('a folder in the air', () => {
  const WIDE = { width: 1280, height: 800 };
  const TALL = { width: 390, height: 844 };
  const COUNTS = [40, 3, 1, 12, 6, 20, 2, 9, 1];
  const PILE = 8;
  const FACES = CABINET.depth + TRAVEL;
  const slot = (row: number): Slot => ({ cabinet: 0, row, x: 0 });
  const board = (at: Pose, width: number, height: number, thickness: number): Solid =>
    solidOf(
      { position: at.position, quaternion: at.quaternion.clone().multiply(FACING) },
      { width, height, thickness },
    );
  const box = (x: number, y: number, z: number, w: number, h: number, d: number): Solid =>
    board({ position: new Vector3(x, y, z), quaternion: new Quaternion() }, w, h, d);
  /** Back with its tab, front, and the pile between them. */
  const solidsOf = (hold: Hold, list: 'beside' | 'below'): { card: Solid[]; pile: Solid } => {
    const { back, depth, angle, front } = hold;
    const its = pose();
    its.position.set(0, 0, depth).applyQuaternion(back.quaternion).add(back.position);
    its.quaternion
      .copy(back.quaternion)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), angle));
    const plane = pileFrame(hold, list, pose());
    const thick = Math.max(0.4, PILE * hold.swell);
    const lies: Spot = { x: 0, y: 0, z: thick / 2, roll: 0, lean: 0 };
    return {
      card: [
        board(back, FOLDER.width, FOLDER.back + FOLDER.tab, 0.1),
        board(its, FOLDER.width, FOLDER.front * front, 0.1),
      ],
      pile: solidOf(spotPose(lies, plane, 21, pose()), {
        width: 15.4,
        height: 21,
        thickness: thick,
      }),
    };
  };
  const drawer = (row: number) => {
    const stand = standFolders(COUNTS);
    const flaps = (gap: number, i: number): [Flap, Flap] => {
      const heads = headsOf(stand, gap);
      const of = (share: number): Flap => {
        const leaning = leaningOf(stand, (n) => heads[n]!, i, share, i === gap ? 1 : 0);
        return { ...leaning, x: 0, y: faceFoot(row) + FOOT, z: FACES - leaning.foot };
      };
      return [of(0), of(1)];
    };
    return { flaps };
  };
  const cases = [WIDE, TALL].flatMap((viewport) =>
    [0, 2, 4].flatMap((row) => [0, 3, 8].map((folder) => ({ viewport, row, folder }))),
  );

  it.each(cases)('touches nothing on its way ($folder in $row, $viewport.width)', (which) => {
    const { viewport, row, folder } = which;
    const list = listIn(viewport);
    const plane = hangingAt(slot(row), viewport);
    const { flaps } = drawer(row);
    const foot = faceFoot(row);
    const face = box(0, foot, FACES + 1, FACE.width, FACE.height, FACE.thickness);
    // Those above and beside it, with their pulls, and the cabinets.
    const wall = box(0, 0, CABINET.depth / 2 + 1.5, 400, 200, CABINET.depth + 5);
    const eyes = standpoint(hangingView(plane, viewport), pose()).position;
    for (let t = 0; t <= 1; t += 1 / 100) {
      const hold = holdAt(t, flaps(folder, folder), plane, list, PILE);
      const { card, pile } = solidsOf(hold, list);
      const all = [...card, pile];
      expect(
        all.every((each) => apart(each, face, 0.3)),
        `face ${t}`,
      ).toBe(true);
      // In the drawer it stands below the next one's face.
      if (hold.back.position.y > foot + 8)
        expect(
          all.every((each) => apart(each, wall, 0.3)),
          `wall ${t}`,
        ).toBe(true);
      for (const n of [folder - 1, folder + 1]) {
        if (n < 0 || n >= COUNTS.length) continue;
        const [back, front] = flaps(folder, n).map((at) => ({
          position: new Vector3(at.x, at.y, at.z),
          quaternion: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -at.lean),
        }));
        const others = [
          board(back!, FOLDER.width, FOLDER.back + FOLDER.tab, 0.1),
          board(front!, FOLDER.width, FOLDER.front, 0.1),
        ];
        // Card gives way by some millimetres.
        expect(
          others.every((other) => all.every((each) => apart(each, other, -0.9))),
          `folder ${n} ${t}`,
        ).toBe(true);
      }
      for (const { middle, radius } of all)
        expect(new Vector3(...middle).distanceTo(eyes)).toBeGreaterThan(radius + 15);
    }
  });

  const views = [WIDE, { width: 1024, height: 768 }, TALL].flatMap((viewport) =>
    [0, 2, 4].map((row) => ({ viewport, row })),
  );
  it.each(views)(
    'lets a notebook of another folder in under it, out of sight ($viewport.width, $row)',
    ({ viewport, row }) => {
      const list = listIn(viewport);
      const plane = hangingAt(slot(row), viewport);
      const { flaps } = drawer(row);
      const { card, pile } = solidsOf(holdAt(1, flaps(3, 3), plane, list, PILE), list);
      const foot = faceFoot(row);
      const around = [
        ...card,
        pile,
        box(0, 0, CABINET.depth / 2 + 1.5, 400, 200, CABINET.depth + 5),
        box(0, foot, FACES + 1, FACE.width, FACE.height, FACE.thickness),
        // All folders of the drawer, with their tabs.
        box(0, foot, FACES - 29, FACE.width, FOOT + FOLDER.back + FOLDER.tab, 58),
      ];
      const eyes = standpoint(hangingView(plane, viewport), pose());
      const hand = heldBefore(eyes, LARGEST, viewport.width / viewport.height);
      const at = pose();
      for (let share = 1; share >= 0; share -= 1 / 200) {
        underPose(plane, farEdge(viewport), LARGEST.height, hand, share, at);
        const solid = solidOf(at, LARGEST);
        around.forEach((each, n) => expect(apart(solid, each, 0.3), `${n} at ${share}`).toBe(true));
      }
      const back = plane.quaternion.clone().invert();
      const eye = eyes.position.clone().sub(plane.position).applyQuaternion(back);
      const half =
        list === 'below'
          ? { x: FOLDER.width / 2, y: FOLDER.front }
          : { x: FOLDER.front, y: FOLDER.width / 2 };
      for (const z of [-0.5, 0.5])
        for (const y of [0, 1]) {
          const corner = new Vector3(0, y * LARGEST.height, z * LARGEST.width)
            .applyQuaternion(at.quaternion)
            .add(at.position)
            .sub(plane.position)
            .applyQuaternion(back);
          corner.lerp(eye, -corner.z / (eye.z - corner.z));
          expect(Math.abs(corner.x)).toBeLessThan(half.x);
          expect(Math.abs(corner.y)).toBeLessThan(half.y);
        }
    },
  );

  it.each([
    [WIDE, 0.11],
    [{ width: 1024, height: 768 }, 0.3],
    [TALL, 0],
  ])('has room in the picture for one that is drawn out of the pile ($width)', (viewport, cut) => {
    const list = listIn(viewport);
    const plane = hangingAt(slot(2), viewport);
    const frame = pileFrame(holdAt(1, drawer(2).flaps(3, 3), plane, list, PILE), list, pose());
    const eyes = standpoint(hangingView(plane, viewport), pose());
    const camera = new PerspectiveCamera(34, viewport.width / viewport.height, 4, 6000);
    camera.position.copy(eyes.position);
    camera.quaternion.copy(eyes.quaternion);
    camera.updateMatrixWorld();
    const pile = new Pile(Array.from({ length: 12 }, () => 1.1));
    pile.list = list;
    pile.want(5, true);
    let most = 0;
    while (pile.step(STEP)) {
      const at = spotPose(pile.spot(5, spot()), frame, LARGEST.height, pose());
      for (const z of [-0.5, 0.5])
        for (const y of [0, 1]) {
          const corner = new Vector3(0, y * LARGEST.height, z * LARGEST.width)
            .applyQuaternion(at.quaternion)
            .add(at.position)
            .project(camera);
          most = Math.max(most, Math.abs(corner.x), Math.abs(corner.y));
        }
    }
    expect(most).toBeLessThan(1 + cut);
  });

  it('starts as it is in the drawer and ends open in its plane', () => {
    const plane = hangingAt(slot(2), WIDE);
    const its = drawer(2).flaps(3, 3);
    const start = holdAt(0, its, plane, 'beside', PILE);
    expect(start.back.position.distanceTo(new Vector3(its[0].x, its[0].y, its[0].z))).toBeCloseTo(
      0,
    );
    expect(start.angle).toBeCloseTo(its[0].lean - its[1].lean);
    const end = holdAt(1, its, plane, 'beside', PILE);
    expect(end.angle).toBeCloseTo(Math.PI);
    expect(end.depth).toBeCloseTo(0);
    expect(end.back.position.distanceTo(plane.position)).toBeCloseTo(0);
  });

  it('is clear of the drawer before it is opened', () => {
    const plane = hangingAt(slot(2), WIDE);
    const its = drawer(2).flaps(3, 3);
    for (let t = 0; t <= 1; t += 1 / 100) {
      const { angle, back } = holdAt(t, its, plane, 'beside', PILE);
      if (t > 0.45 && angle > 0.25)
        expect(back.position.y, `${t}`).toBeGreaterThan(faceFoot(2) + FACE.height);
    }
  });

  it.each([WIDE, TALL])('is a short way from there ($width)', (viewport) => {
    const plane = hangingAt(slot(2), viewport);
    const before = standpoint(drawerView(slot(2), viewport, 28), pose());
    const after = standpoint(hangingView(plane, viewport), pose());
    expect(before.position.distanceTo(after.position)).toBeLessThan(25);
    expect(before.quaternion.angleTo(after.quaternion)).toBeLessThan(0.25);
  });

  it('comes to rest soon', () => {
    const float = new Float();
    float.arrive();
    let time = 0;
    while (float.step(1 / 60)) time += 1 / 60;
    expect(time).toBeGreaterThan(1);
    expect(time).toBeLessThan(3);
    const plane = hangingAt(slot(2), WIDE);
    expect(float.apply(plane, 1, pose()).position).toEqual(plane.position);
  });

  it('lets a notebook go straight off the pile before it comes to the hand', () => {
    const plane = hangingAt(slot(2), WIDE);
    const frame = pileFrame(
      holdAt(1, drawer(2).flaps(3, 3), plane, 'beside', PILE),
      'beside',
      pose(),
    );
    const top = spotPose({ x: 0, y: 0, z: PILE - 0.6, roll: 0, lean: 0 }, frame, 21, pose());
    const eyes = standpoint(hangingView(plane, WIDE), pose());
    const hand = heldBefore(eyes, LARGEST, 1.6);
    const under = solidOf(spotPose({ x: 0, y: 0, z: 3, roll: 0, lean: 0 }, frame, 21, pose()), {
      width: 15.4,
      height: 21,
      thickness: 6,
    });
    const normal = new Vector3(0, 0, 1).applyQuaternion(frame.quaternion);
    let last = -Infinity;
    for (let share = 0; share <= 1; share += 1 / 100) {
      const at = liftPose(top, frame, hand, share, pose());
      expect(apart(solidOf(at, { ...LARGEST, thickness: 1.2 }), under, 0), `${share}`).toBe(true);
      const height = at.position.dot(normal);
      expect(height).toBeGreaterThan(last - 0.15);
      last = height;
    }
  });
});
