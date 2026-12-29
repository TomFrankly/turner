import type { Pose } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';

// Where notebooks are outside their folder. They are laid out in a plane that faces the reader: x to the right, y up
// and z toward the reader. Poses have a standing book's axes.

/** The middle of a notebook in such a plane, cm, and how it is turned, radians. */
export interface Spot {
  x: number;
  y: number;
  z: number;
  /** Counterclockwise. */
  roll: number;
  /** Its head toward the reader. */
  lean: number;
}

const X = new Vector3(1, 0, 0);
const UP = new Vector3(0, 1, 0);
const TO_READER = new Vector3(0, 0, 1);
/** Turns the front of a standing book, which looks along x, to the reader. */
export const FACING = new Quaternion().setFromAxisAngle(UP, -Math.PI / 2);
const turn = new Quaternion();
const back = new Quaternion();
const start = new Vector3();
const end = new Vector3();

/** Goes from 0 to 1, and starts and ends without a jerk. */
export const smoother = (t: number): number => {
  const s = Math.min(1, Math.max(0, t));
  return s * s * s * (s * (6 * s - 15) + 10);
};

/** The part of a movement that runs from one share of it to another. */
export const during = (share: number, [from, to]: readonly [number, number]): number =>
  smoother((share - from) / (to - from));

export const pose = (): Pose => ({ position: new Vector3(), quaternion: new Quaternion() });

export function copyPose(from: Pose, to: Pose): Pose {
  to.position.copy(from.position);
  to.quaternion.copy(from.quaternion);
  return to;
}

/** @param frame origin and axes of the plane @param height of the notebook, cm */
export function spotPose(spot: Spot, frame: Pose, height: number, out: Pose): Pose {
  out.quaternion
    .copy(frame.quaternion)
    .multiply(turn.setFromAxisAngle(TO_READER, spot.roll))
    .multiply(turn.setFromAxisAngle(X, spot.lean))
    .multiply(FACING);
  out.position
    .set(spot.x, spot.y, spot.z)
    .applyQuaternion(frame.quaternion)
    .add(frame.position)
    .sub(end.set(0, height / 2, 0).applyQuaternion(out.quaternion));
  return out;
}

/** Seconds from its spot to the hand, and back. */
export const TAKE = 0.8;
export const RETURN = 0.68;
/** Shares of the way: until when it is drawn up, and from when to when it goes toward the reader and aside. */
const UPWARD = 0.24;
const AWAY = [0.08, 0.8] as const;
const ASIDE = [0.34, 1] as const;

/**
 * Between its spot and the hand: up in the plane, away from the others, and aside to where it is held. The stages
 * overlap where there is room.
 *
 * @param rest where it is while nobody holds it @param frame of the plane
 * @param up how far it has to be drawn up first, cm @param share 0 in its spot, 1 in the hand @param out not `rest`
 */
export function handPose(
  rest: Pose,
  frame: Pose,
  up: number,
  hand: Pose,
  share: number,
  out: Pose,
): Pose {
  const drawn = up * Math.sin((Math.PI / 2) * Math.min(1, share / UPWARD)) ** 2;
  const away = during(share, up ? [UPWARD * 0.8, AWAY[1]] : AWAY);
  const aside = during(share, ASIDE);
  back.copy(frame.quaternion).invert();
  start.copy(rest.position).applyQuaternion(back);
  end.copy(hand.position).applyQuaternion(back);
  out.position
    .set(
      start.x + (end.x - start.x) * aside,
      start.y + drawn + (end.y - start.y - drawn) * aside,
      start.z + (end.z - start.z) * away,
    )
    .applyQuaternion(frame.quaternion);
  out.quaternion.copy(rest.quaternion).slerp(hand.quaternion, aside);
  return out;
}
