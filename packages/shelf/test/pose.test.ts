import type { BookcasePlacement } from '@turner/core';
import { arrange, syntheticLibrary } from '@turner/library';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { measure } from '../src/joinery.ts';
import { fromReader, pose, restPose, toReader } from '../src/pose.ts';

const near = (a: Vector3, b: Vector3) => expect(a.distanceTo(b)).toBeLessThan(1e-6);

describe('toReader', () => {
  it('finds the middle of the back cover, and its axes', () => {
    const standing = pose();
    const lying = toReader(standing, { width: 14, height: 22, thickness: 3 });
    // The front cover of a standing book faces +x and its spine +z.
    near(lying.position, new Vector3(-1.5, 11, 0));
    near(new Vector3(0, 1, 0).applyQuaternion(lying.quaternion), new Vector3(1, 0, 0));
    near(new Vector3(0, 0, 1).applyQuaternion(lying.quaternion), new Vector3(0, -1, 0));
    near(new Vector3(1, 0, 0).applyQuaternion(lying.quaternion), new Vector3(0, 0, -1));
  });

  it('is undone by fromReader', () => {
    const size = { width: 12, height: 19, thickness: 4 };
    const before = pose();
    before.position.set(3, 40, -7);
    before.quaternion.set(0.1, 0.5, -0.2, 0.7).normalize();
    const after = fromReader(toReader(before, size), size);
    near(after.position, before.position);
    expect(after.quaternion.angleTo(before.quaternion)).toBeLessThan(1e-6);
  });
});

const books = syntheticLibrary(1200);
const pamphlets = books.map((book, i) => ({ ...book, wordCount: 60 + ((i * 7919) % 6000) }));

describe('restPose', () => {
  it.each([
    ['books', 'spine', books],
    ['books', 'cover', books],
    ['books', 'mixed', books],
    ['pamphlets', 'spine', pamphlets],
    ['pamphlets', 'mixed', pamphlets],
  ] as const)('keeps %s inside their shelves when showing %s', (_, display, collection) => {
    const arrangement = arrange(collection, { display });
    const { spec } = arrangement;
    const { floors } = measure(spec);
    const cases = new Map(
      arrangement.bookcases.map((place): [number, BookcasePlacement] => [place.index, place]),
    );
    for (const placement of arrangement.books) {
      const place = cases.get(placement.bookcase)!;
      const { position, quaternion } = restPose(placement, place, pose());
      const { width, height, thickness } = placement.size;
      const floor = floors[placement.shelf]!;
      for (let corner = 0; corner < 8; corner++) {
        const point = new Vector3(
          (corner & 1 ? 0.5 : -0.5) * thickness,
          corner & 2 ? height : 0,
          (corner & 4 ? 0.5 : -0.5) * width,
        )
          .applyQuaternion(quaternion)
          .add(position)
          .sub(new Vector3(place.x, 0, place.z))
          .applyAxisAngle(new Vector3(0, 1, 0), -place.rotation);
        const message = `${placement.bookId} on shelf ${placement.shelf}`;
        expect(point.y, message).toBeGreaterThan(floor - 0.15);
        expect(point.y, message).toBeLessThan(floor + spec.shelfHeights[placement.shelf]!);
        expect(Math.abs(point.x), message).toBeLessThan(spec.shelfWidth / 2 + 0.15);
        expect(point.z, message).toBeGreaterThan(0.2);
        expect(point.z, message).toBeLessThan(spec.shelfDepth);
      }
    }
  });
});
