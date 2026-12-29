import {
  coilOf,
  coverOffset,
  holeAt,
  notebookBox,
  notebookDimensions,
} from '@turner/cover/notebook-size';
import { Box3, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { bindBook } from '../src/bind.ts';
import type { BookObject } from '../src/book-object.ts';
import type { CoilBinding } from '../src/coil-binding.ts';
import { wireAt } from '../src/coil.ts';
import { solvePose } from '../src/pose.ts';
import { StackProfile } from '../src/stack-profile.ts';
import { buzz, landing, Rig, wander, type Path } from './feel.ts';
import { play } from './jumps.ts';

const SIZES = [1, 3, 40, 150];

type Point = { x: number; y: number };
type Line = Point[];
type Segment = [Point, Point];

/** By how much the wire overlaps the rim of the hole in a leaf or cover, cm; negative when it is clear. */
function pinch(leafCount: number, pose: { gutterX: number; gutterY: number }, points: Line) {
  const { radius, wire, hole, inset } = coilOf(notebookDimensions(leafCount));
  let along = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const length = Math.hypot(dx, dy);
    if (along + length < inset) {
      along += length;
      continue;
    }
    const share = (inset - along) / length;
    const [x, y] = [a.x + dx * share - pose.gutterX, a.y + dy * share - pose.gutterY];
    const distance = Math.hypot(x, y);
    const crossing = Math.abs(x * dx + y * dy) / (distance * length);
    return (Math.abs(distance - radius) + wire) / crossing - hole.width / 2;
  }
  return Infinity;
}

const layer = (profile: StackProfile, at: number): Line =>
  Array.from({ length: profile.columns }, (_, i) => ({
    x: profile.x[at * profile.columns + i]!,
    y: profile.y[at * profile.columns + i]!,
  }));

function crosses([a, b]: Segment, [c, d]: Segment): boolean {
  const side = (p: Point, q: Point, r: Point) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < -1e-9 && side(c, d, a) * side(c, d, b) < -1e-9;
}

describe.each(SIZES)('a notebook of %i leaves', (leafCount) => {
  const d = notebookDimensions(leafCount);

  it('keeps leaves and covers on the wire, and apart, however far a cover is folded', () => {
    const left = new StackProfile(d, 'left');
    const right = new StackProfile(d, 'right');
    for (const turned of new Set([0, 1, leafCount >> 1, leafCount])) {
      for (const [front, back] of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1].flatMap((t) => [
        [t, 1] as const,
        [1, t] as const,
      ])) {
        const pose = solvePose(d, turned, front, back);
        left.update(pose);
        right.update(pose);
        const lines: Line[][] = [left, right].map((stack) =>
          stack.thickness > 0 ? [layer(stack, 0), layer(stack, stack.layers - 1)] : [],
        );
        for (const line of lines.flat()) expect(pinch(leafCount, pose, line)).toBeLessThan(1e-3);
        const ends = lines.map((some) => some.map((line): Segment => [line[0]!, line.at(-1)!]));
        for (const a of ends[0]!) for (const b of ends[1]!) expect(crosses(a, b)).toBe(false);
        // Nothing sinks into the desk.
        if (front === 1 && back === 1)
          for (const { y } of lines.flat(2)) expect(y).toBeGreaterThan(0);
      }
    }
  });

  it('has a turn of the coil in every hole, wherever a leaf may be', () => {
    const coil = coilOf(d);
    const steepest = Math.asin(coverOffset(d) / coil.radius);
    const point = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < coil.holes; i++) {
      for (let angle = -steepest; angle <= Math.PI + steepest; angle += 0.1) {
        wireAt(d, i, angle, point);
        expect(Math.abs(point.z - holeAt(coil, i)) + coil.wire).toBeLessThan(coil.hole.height / 2);
      }
      expect(Math.abs(holeAt(coil, i)) + coil.hole.height / 2).toBeLessThan(d.pageHeight / 2 - 0.2);
    }
  });

  it('finds the place on its front under a point, and the point over a place', () => {
    const { book } = new Rig({ display: 60, mouse: 125, notebook: leafCount, leavesTurned: 0 });
    book.close('front');
    for (let i = 0; i < 300; i++) book.update(1 / 60);
    const binding = book.binding as CoilBinding;
    const down = new Vector3(0, -1, 0);
    for (const place of [
      { x: 0.3, y: 0.1 },
      { x: 0.8, y: 0.9 },
    ]) {
      const point = binding.placeOnFront(place, new Vector3());
      expect(Math.sign(point.z)).toBe(Math.sign(place.y - 0.5));
      const ray = new Raycaster(point.setY(50), down);
      const found = binding.pointOnFront(ray)!;
      expect(found.x).toBeCloseTo(place.x, 2);
      expect(found.y).toBeCloseTo(place.y, 2);
    }
    expect(binding.pointOnFront(new Raycaster(new Vector3(90, 50, 0), down))).toBeNull();
  });

  it('closes to the box that a stand-in for it fills', () => {
    const { book } = new Rig({ display: 60, mouse: 125, notebook: leafCount, leavesTurned: 0 });
    book.close('front');
    for (let i = 0; i < 300; i++) book.update(1 / 60);
    const { width, height, axis } = notebookBox(d);
    const { min, max } = book.closedBounds;
    expect((min.x + max.x) / 2).toBeCloseTo(0, 1);
    expect(max.x - min.x).toBeCloseTo(width, 1);
    expect(max.z - min.z).toBeCloseTo(height, 5);
    expect(min.y).toBeGreaterThan(0);
    expect(min.y).toBeLessThan(0.03);
    expect(book.local.position.x + book.pose.gutterX).toBeCloseTo(axis.x, 6);
    expect(book.pose.gutterY).toBeCloseTo(axis.y, 6);
  });
});

const ease = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const drag =
  (from: readonly [number, number], to: readonly [number, number], until = Infinity): Path =>
  (t) => {
    const s = ease((t - 0.1) / 0.8);
    return t < until
      ? { x: from[0] + (to[0] - from[0]) * s, y: 1.6, z: from[1] + (to[1] - from[1]) * s }
      : null;
  };

describe.each([
  [3, 1],
  [40, 39],
  [150, 1],
  [150, 75],
])('in a notebook of %i leaves with %i turned, a leaf', (notebook, leavesTurned) => {
  it.each<[string, Path | undefined]>([
    ['turned by key', undefined],
    ['taken by its corner', drag([13, -9], [-10, -7], 1.2)],
    ['taken by its middle', drag([7, 0], [-6, 1], 1.2)],
    ['twisted', drag([13, -9], [-6, 9], 1.2)],
  ])('%s stays on the wire and lies down', (_, path) => {
    const rig = new Rig({ display: 60, mouse: 125, notebook, leavesTurned });
    const { inset, radius, wire } = coilOf(rig.book.dimensions);
    let pinched = -Infinity;
    let inside = 0;
    rig.play({
      duration: 4,
      ...(path && { path }),
      each: (leaf) => {
        const { columns, rows, positions: p } = leaf['surface'];
        const { pose } = rig.book;
        const spacing = rig.book.dimensions.pageWidth / (columns - 1);
        for (let r = 0; r < rows; r++) {
          const line = Array.from({ length: 12 }, (_, c) => {
            const i = (r * columns + c) * 3;
            return { x: p[i]!, y: p[i + 1]! };
          });
          pinched = Math.max(pinched, pinch(notebook, pose, line));
          // Beyond its hole the leaf is outside the coil, and does not cut it again.
          for (let c = Math.ceil((inset + 0.4) / spacing); c < 12; c++) {
            const away = Math.hypot(line[c]!.x - pose.gutterX, line[c]!.y - pose.gutterY);
            inside = Math.max(inside, radius + wire - away);
          }
        }
      },
    });
    // The sum of a few chords and arcs; the wire is 2 mm thick.
    expect(pinched).toBeLessThan(0.01);
    expect(inside).toBeLessThan(0.02);
    expect(rig.book.state).toMatchObject({ settled: true });
  });
});

it('feels as calm as a bound book', () => {
  const held = new Rig({ display: 60, mouse: 125, tremor: 0.5, notebook: 40, leavesTurned: 20 });
  const frames = held.play({ duration: 3, path: drag([13, 8], [-7, 8]) });
  expect(wander(frames, 1.6, 3)).toBeLessThan(0.6);
  expect(buzz(frames, 1.6, 3).peak).toBeLessThan(0.3);
  const turned = new Rig({ display: 60, mouse: 125, notebook: 40, leavesTurned: 20 });
  const { wobble, reversals } = landing(turned.play({ duration: 4 }), 0.74);
  expect(wobble).toBeLessThan(0.1);
  expect(reversals).toBe(0);
});

const to = (spread: number) => (book: BookObject, _: number, frame: number) => {
  if (frame === 0) book.goToPage(spread * 2);
};

it.each([
  [1, 0, 1],
  [3, 3, 0],
  [40, 20, 24],
  [150, 2, 150],
  [150, 150, 0],
])('jumps, of %i leaves, from spread %i to %i without leaves crossing', (leaves, from, goal) => {
  const { records, book } = play(from, 6, to(goal), 0, 60, leaves);
  expect(book.state).toMatchObject({ settled: true, spread: goal });
  for (const { crossing, where } of records) expect(crossing, where).toBeLessThan(0.1);
});

it('tells the artwork of a notebook from that of a book', () => {
  const art = { front: { width: 8, height: 8 }, plastic: '#246', inside: '#357', coil: '#135' };
  const { notebook, bound } = {
    notebook: notebookDimensions(3),
    bound: { ...notebookDimensions(3), binding: undefined } as never,
  };
  expect(() => bindBook(bound, art as never)).toThrow(TypeError);
  const binding = bindBook(notebook, art as never);
  binding.update(solvePose(notebook, 0, 0, 1));
  // The coil is seen from outside: its faces are wound the way their normals point.
  const { position, normal } = (binding as CoilBinding)['coil'].geometry.attributes;
  const index = (binding as CoilBinding)['coil'].geometry.index!;
  const [a, b, c, n] = Array.from({ length: 4 }, () => new Vector3());
  for (let i = 0; i < index.count; i += 3) {
    a!.fromBufferAttribute(position!, index.getX(i));
    b!.fromBufferAttribute(position!, index.getX(i + 1)).sub(a!);
    c!.fromBufferAttribute(position!, index.getX(i + 2)).sub(a!);
    n!.fromBufferAttribute(normal!, index.getX(i));
    expect(b!.cross(c!).dot(n!)).toBeGreaterThan(0);
  }
  expect(new Box3().setFromObject(binding).isEmpty()).toBe(false);
  binding.dispose();
});
