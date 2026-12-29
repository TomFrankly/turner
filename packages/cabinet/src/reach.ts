import type { Pose } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';
import type { FanPlace } from './fan.ts';

// Where notebooks are between the fan and the hand. Poses have a standing book's axes, in the frame of the cabinets.

const UP = new Vector3(0, 1, 0);
const TO_READER = new Vector3(0, 0, 1);
/** Turns the front of a standing book, which looks along x, to the reader. */
export const FACING = new Quaternion().setFromAxisAngle(UP, -Math.PI / 2);
const quaternion = new Quaternion();
const back = new Quaternion();
const start = new Vector3();
const end = new Vector3();

/** Goes from 0 to 1, and starts and ends without a jerk. */
export const smoother = (t: number): number => {
  const s = Math.min(1, Math.max(0, t));
  return s * s * s * (s * (6 * s - 15) + 10);
};

/**
 * A notebook in the fan.
 *
 * @param frame the plane of the fan, see `fanFrame`
 * @param drawn 0 in its row, 1 drawn up out of it
 */
export function fanPose(
  place: FanPlace,
  frame: Pose,
  drawn: number,
  height: number,
  out: Pose,
): Pose {
  out.quaternion
    .setFromAxisAngle(TO_READER, place.roll)
    .multiply(FACING)
    .premultiply(frame.quaternion);
  out.position
    .set(place.x, place.y + drawn * place.lift, place.z + drawn * place.nearer)
    .applyQuaternion(frame.quaternion)
    .add(frame.position)
    .sub(end.set(0, height / 2, 0).applyQuaternion(out.quaternion));
  return out;
}

/** Share of the way in which a notebook only leaves the plane of the fan, before it turns or goes aside. */
const LEAVING = 0.3;

/** Moves a notebook from the fan toward the hand: first away from the others, and then to where it is held. */
export function towardHand(from: Pose, hand: Pose, frame: Pose, share: number): Pose {
  const leave = smoother(share / (1 - LEAVING));
  const aside = smoother((share - LEAVING) / (1 - LEAVING));
  back.copy(frame.quaternion).invert();
  start.copy(from.position).applyQuaternion(back);
  end.copy(hand.position).applyQuaternion(back);
  from.position
    .set(
      start.x + (end.x - start.x) * aside,
      start.y + (end.y - start.y) * aside,
      start.z + (end.z - start.z) * leave,
    )
    .applyQuaternion(frame.quaternion);
  from.quaternion.slerp(hand.quaternion, aside);
  return from;
}
