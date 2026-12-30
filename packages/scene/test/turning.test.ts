import { expect, test } from 'vitest';
import { follow, type Turn, turned } from '../src/turning.ts';

/** A step: up, in, and up again. */
const STEP: Turn[] = [
  [4, 0],
  [4, 2, 0.2],
  [2, 2, 0.2],
  [2, 5],
];

test('rounds corners by the radius asked for, with normals that point out of the piece', () => {
  const stations = follow(STEP);
  expect(stations[0]).toMatchObject({ r: 4, y: 0, nr: 1 });
  for (const { nr, ny } of stations) expect(Math.hypot(nr, ny)).toBeCloseTo(1, 9);
  const outer = stations.filter(({ r, y }) => r > 3.5 && y > 1.7 && r < 4 + 1e-9);
  for (const { r, y, nr, ny } of outer) {
    if (nr < 1e-6 || ny < 1e-6) continue;
    // On a circle about a point inside the corner.
    expect(r - 0.2 * nr).toBeCloseTo(3.8, 6);
    expect(y - 0.2 * ny).toBeCloseTo(1.8, 6);
  }
});

test('finds the crevice of a step, and only that', () => {
  const deep = follow(STEP).filter((station) => station.deep > 0);
  expect(deep.length).toBeGreaterThan(2);
  for (const { r, y } of deep) expect(Math.hypot(r - 2, y - 2)).toBeLessThan(0.25);
});

test('faces outward and closes round the axis', () => {
  const geometry = turned(STEP, 12);
  const [position, normal, index] = [
    geometry.getAttribute('position'),
    geometry.getAttribute('normal'),
    geometry.getIndex()!,
  ];
  const at = (i: number) => [position.getX(i), position.getY(i), position.getZ(i)] as const;
  for (let i = 0; i < index.count; i += 3) {
    const corners = [0, 1, 2].map((k) => index.getX(i + k));
    const [a, b, c] = corners.map(at) as [
      ReturnType<typeof at>,
      ReturnType<typeof at>,
      ReturnType<typeof at>,
    ];
    const [u, v] = [b.map((x, k) => x - a[k]!), c.map((x, k) => x - a[k]!)] as [number[], number[]];
    const face = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const out = corners[0]!;
    const along =
      face[0]! * normal.getX(out) + face[1]! * normal.getY(out) + face[2]! * normal.getZ(out);
    expect(along).toBeGreaterThan(-1e-9);
  }
  const [first, last] = [at(0), at(12)];
  first.forEach((x, k) => expect(last[k]).toBeCloseTo(x, 9));
});
