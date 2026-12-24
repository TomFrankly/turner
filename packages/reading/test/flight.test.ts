import { Box3, Euler, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Flight } from '../src/flight.ts';
import {
  type ClosedBookPose,
  newPose,
  placeClosed,
  poseOf,
  transformPose,
  turnPose,
} from '../src/pose.ts';

const book = () => ({
  closedBounds: new Box3(new Vector3(-7.6, 0.03, -11), new Vector3(7.1, 2.9, 11)),
  position: new Vector3(),
  quaternion: new Quaternion(),
  scale: new Vector3(1, 1, 1),
});
const onShelf = (): ClosedBookPose => ({
  position: new Vector3(40, 120, -30),
  quaternion: new Quaternion().setFromEuler(new Euler(0.3, 1.2, -1.5)),
  size: { width: 13, height: 20.5, thickness: 3.4 },
});
const close = (a: ClosedBookPose, b: ClosedBookPose) => {
  expect(a.position.distanceTo(b.position)).toBeLessThan(1e-9);
  expect(Math.abs(a.quaternion.dot(b.quaternion))).toBeCloseTo(1, 12);
  for (const side of ['width', 'height', 'thickness'] as const)
    expect(a.size[side]).toBeCloseTo(b.size[side], 9);
};

describe('placing a closed book', () => {
  it.each([false, true])('puts its corners where the pose says, face down: %s', (faceDown) => {
    const b = book();
    const pose = onShelf();
    placeClosed(b, pose, faceDown);
    const matrix = new Matrix4().compose(b.position, b.quaternion, b.scale);
    const { width, height, thickness } = pose.size;
    const at = (x: number, y: number, z: number) =>
      new Vector3(x, y, z).applyQuaternion(pose.quaternion).add(pose.position);
    // The fore-edge corner of the front cover at the foot. Shut face down the book is half a turn about
    // the spine from its other self: mirrored in x = 0, and in the middle of its thickness.
    const { min, max } = b.closedBounds;
    const corner = faceDown ? new Vector3(-max.x, min.y, max.z) : max.clone();
    expect(
      corner.applyMatrix4(matrix).distanceTo(at(width / 2, thickness, height / 2)),
    ).toBeLessThan(1e-9);
    close(poseOf(b, faceDown, newPose()), pose);
  });

  it('survives a change of space and back', () => {
    const camera = new PerspectiveCamera();
    camera.position.set(3, 90, 200);
    camera.lookAt(20, 100, 0);
    camera.updateMatrixWorld();
    const pose = transformPose(onShelf(), camera.matrixWorldInverse);
    close(transformPose(pose, camera.matrixWorld), onShelf());
  });
});

describe('Flight', () => {
  const stage = () => poseOf(book(), false, newPose());
  const eye = new Vector3(10, 60, 90);
  const run = (direction: 'arrive' | 'leave', lands: boolean) => {
    const flight = new Flight(onShelf(), stage(), { direction, lands, eye });
    const path = [flight.sample(newPose())];
    let landings = 0;
    while (!flight.done) {
      if (flight.step(1 / 60)) landings++;
      path.push(flight.sample(newPose()));
    }
    return { path, landings };
  };

  it.each([
    ['arrive', true],
    ['arrive', false],
    ['leave', true],
    ['leave', false],
  ] as const)('begins and ends exactly where it should: %s, landing: %s', (direction, lands) => {
    const { path, landings } = run(direction, lands);
    close(path[0]!, direction === 'arrive' ? onShelf() : stage());
    close(path.at(-1)!, direction === 'arrive' ? stage() : onShelf());
    expect(landings).toBe(direction === 'arrive' && lands ? 1 : 0);
  });

  it('moves without jumps', () => {
    for (const lands of [true, false]) {
      const { path } = run('arrive', lands);
      const steps = path.slice(1).map((p, i) => p.position.distanceTo(path[i]!.position));
      expect(Math.max(...steps)).toBeLessThan(7);
      const jerks = steps.slice(1).map((s, i) => Math.abs(s - steps[i]!));
      // Touching the desk is the one abrupt moment.
      expect(Math.max(...jerks)).toBeLessThan(1);
    }
  });

  it('never dips into the desk', () => {
    const { path } = run('arrive', true);
    for (const { position, quaternion, size } of path) {
      for (const x of [-1, 1]) {
        for (const z of [-1, 1]) {
          const corner = new Vector3((x * size.width) / 2, 0, (z * size.height) / 2);
          expect(corner.applyQuaternion(quaternion).add(position).y).toBeGreaterThan(-0.02);
        }
      }
    }
  });
});

describe('a book in the hand', () => {
  it('stays there, wherever the hand goes, until it is time', () => {
    const hand = onShelf();
    const flight = new Flight(hand, poseOf(book(), false, newPose()), { lands: true, after: 0.5 });
    flight.step(0.4);
    hand.position.x += 12;
    close(flight.sample(newPose()), hand);
    expect(flight.distance).toBe(0);
    flight.step(0.4);
    expect(flight.distance).toBeGreaterThan(0);
    expect(flight.remaining).toBeCloseTo(flight.duration - 0.3);
  });
});

describe('a book sent back before it has come', () => {
  it('gives the stage back from where it was, not from the full', () => {
    const flight = new Flight(onShelf(), poseOf(book(), false, newPose()), {
      direction: 'leave',
      lands: false,
      eye: new Vector3(10, 60, 90),
      presence: 0.3,
    });
    expect(flight.presence).toBeCloseTo(0.3);
    expect(flight.distance).toBe(1);
    flight.finish();
    expect(flight.presence).toBe(0);
    expect(flight.distance).toBe(0);
  });
});

describe('turning a book over', () => {
  it('leaves it in the same space, back cover up', () => {
    const pose = onShelf();
    const middle = ({ position, quaternion, size }: ClosedBookPose) =>
      new Vector3(0, size.thickness / 2, 0).applyQuaternion(quaternion).add(position);
    const before = middle(pose);
    const up = new Vector3(0, 1, 0).applyQuaternion(pose.quaternion);
    turnPose(pose, Math.PI);
    expect(middle(pose).distanceTo(before)).toBeLessThan(1e-9);
    expect(new Vector3(0, 1, 0).applyQuaternion(pose.quaternion).dot(up)).toBeCloseTo(-1);
    close(turnPose(pose, -Math.PI), onShelf());
  });
});
