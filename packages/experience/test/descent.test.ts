import { newPose } from '@turner/reading';
import { type CameraPose, eyeDirection } from '@turner/scene/rig';
import { MathUtils, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { frameAtDesk } from '../src/carry.ts';
import { Descent } from '../src/descent.ts';
import { edgeBehind, PLACE, TOP } from '../src/writing-desk.ts';

const DT = 1 / 60;
const HEIGHT = 74;
const SIZE = { width: 15.6, height: 21.2, thickness: 1.2 };
const FRONT = { out: new Vector3(0, 0, 1), distance: 122 };

/** A reader at an open drawer, of which the lowest are row 0, with a notebook in the hand. */
function begin(row: number, aspect: number, back = false) {
  const narrow = aspect < 1;
  const camera = new PerspectiveCamera(34, aspect, 4, 6000);
  camera.position.set(0, (narrow ? 132 : 93) + 33 * row, narrow ? 195 : 157);
  camera.rotation.x = -MathUtils.degToRad(46);
  camera.updateMatrixWorld();
  const spine = new Vector3(0, HEIGHT, edgeBehind(FRONT, camera, HEIGHT) + TOP.depth / 2 + PLACE.z);
  const pose = (): CameraPose => ({
    position: new Vector3(),
    quaternion: new Quaternion(),
    fov: 34,
  });
  const home = pose();
  home.position.copy(camera.position).sub(spine);
  home.quaternion.copy(camera.quaternion);
  const frame = frameAtDesk(
    'desk',
    aspect,
    { pageWidth: 14.8, pageHeight: 21, thickness: 1.2 },
    'right',
  );
  const desk = pose();
  desk.position
    .copy(frame.target)
    .addScaledVector(eyeDirection(frame.pitch, frame.yaw), frame.distance);
  desk.quaternion.setFromRotationMatrix(
    new Matrix4().lookAt(desk.position, frame.target, new Vector3(0, 1, 0)),
  );

  const distance = narrow ? 80 : 49;
  const away = Object.assign(newPose(), { size: { ...SIZE } });
  away.position.set(0, 0, -distance).applyQuaternion(home.quaternion).add(home.position);
  away.quaternion
    .copy(home.quaternion)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2));
  const stage = Object.assign(newPose(), { size: { ...SIZE } });
  const now = pose();
  const descent = new Descent({ away, stage }, { home, desk, now });
  if (back) {
    descent.finish();
    descent.turnBack();
  }
  const eye = new PerspectiveCamera(34, aspect, 4, 6000);
  const step = () => {
    descent.advance(DT);
    const { along, up } = descent.toward;
    now.position.lerpVectors(home.position, desk.position, along);
    now.position.y = MathUtils.lerp(home.position.y, desk.position.y, up);
    now.quaternion.slerpQuaternions(home.quaternion, desk.quaternion, along);
    eye.position.copy(now.position);
    eye.quaternion.copy(now.quaternion);
    eye.updateMatrixWorld();
    const landed = descent.step();
    return { landed, book: descent.sample(newPose()), eye };
  };
  return { descent, step, away, stage, home };
}

const cases = [1.8, 1.54, 0.51].flatMap((aspect) =>
  [0, 1, 2, 3, 4].map((row) => [aspect, row] as const),
);

describe('the way down to the desk', () => {
  it.each(cases)(
    'keeps clear of the desk, and in the picture: aspect %s, row %s',
    (aspect, row) => {
      const { step, descent } = begin(row, aspect);
      const corner = new Vector3();
      let landings = 0;
      while (!descent.done) {
        const { landed, book, eye } = step();
        landings += Number(landed);
        for (const x of [-0.5, 0.5])
          for (const z of [-0.5, 0.5]) {
            corner
              .set(x * SIZE.width, 0, z * SIZE.height)
              .applyQuaternion(book.quaternion)
              .add(book.position);
            const beforeDesk = corner.z < -TOP.depth / 2 - PLACE.z;
            if (!beforeDesk) expect(corner.y).toBeGreaterThan(-0.05);
            corner.project(eye);
            expect(Math.abs(corner.x)).toBeLessThan(1);
            expect(Math.abs(corner.y)).toBeLessThan(1);
          }
      }
      expect(landings).toBe(1);
    },
  );

  it('takes between two and three seconds, begins and ends at rest, and has no jumps', () => {
    const { step, descent, away, stage } = begin(2, 1.8);
    expect(descent.remaining).toBeGreaterThan(2);
    expect(descent.remaining).toBeLessThan(3);
    let last = away.position.clone();
    const speeds: number[] = [];
    while (!descent.done) {
      const { book } = step();
      speeds.push(book.position.distanceTo(last) / DT);
      last = book.position.clone();
    }
    expect(last.distanceTo(stage.position)).toBeLessThan(1e-9);
    expect(speeds[0]).toBeLessThan(2);
    expect(speeds.at(-1)).toBeLessThan(8);
    for (let i = 1; i < speeds.length; i++)
      expect(Math.abs(speeds[i]! - speeds[i - 1]!)).toBeLessThan(9);
  });

  it('turns round, and is hurried, without a jolt', () => {
    const { step, descent, away } = begin(2, 1.8);
    let last = step().book.position;
    let speed = 0;
    let frames = 0;
    for (; !(descent.leaving && descent.done); frames++) {
      if (frames === 40) descent.hurry();
      if (frames === 60) descent.turnBack();
      const { position } = step().book;
      const now = position.distanceTo(last) / DT;
      expect(Math.abs(now - speed)).toBeLessThan(45);
      [last, speed] = [position, now];
    }
    expect(last.distanceTo(away.position)).toBeLessThan(1e-9);
  });

  it('lays a notebook onto its pile from above', () => {
    const { step, descent, away } = begin(2, 1.8, true);
    const hand = Object.assign(newPose(), {
      position: away.position.clone(),
      quaternion: away.quaternion.clone(),
      size: SIZE,
    });
    descent.hand = hand;
    away.position.add(new Vector3(6, -18, -20));
    const normal = new Vector3(0, 1, 0).applyQuaternion(away.quaternion);
    while (!descent.done) {
      const { position } = step().book;
      const from = position.clone().sub(away.position);
      const above = from.dot(normal);
      expect(above).toBeGreaterThan(-1e-9);
      if (above < 4) expect(from.addScaledVector(normal, -above).length()).toBeLessThan(2.5);
    }
  });

  it.each(cases)('is seen until it lies on the pile: aspect %s, row %s', (aspect, row) => {
    const { step, descent, away, home } = begin(row, aspect, true);
    descent.hand = Object.assign(newPose(), {
      position: away.position.clone(),
      quaternion: away.quaternion.clone(),
      size: SIZE,
    });
    // On the right side of a folder that fills a wide picture, or in the upper half of a tall one.
    const [x, y, distance] = aspect < 1 ? [0, 12, 91] : [11.6, 1, 65];
    away.position.set(x, y, -distance).applyQuaternion(home.quaternion).add(home.position);
    const corner = new Vector3();
    let most = 0;
    while (!descent.done) {
      const { book, eye } = step();
      for (const x of [-0.5, 0.5])
        for (const z of [-0.5, 0.5]) {
          corner
            .set(x * SIZE.width, 0, z * SIZE.height)
            .applyQuaternion(book.quaternion)
            .add(book.position)
            .project(eye);
          most = Math.max(most, Math.abs(corner.x), Math.abs(corner.y));
        }
    }
    expect(most).toBeLessThan(1);
  });
});
