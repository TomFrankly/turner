import type { BookSize } from '@turner/core';
import { Quaternion, Vector3 } from 'three';
import { copyPose, type Pose, pose } from './pose.ts';

/** A movement of one book: writes its pose at a time in seconds, and says how sheltered it is. */
export interface Motion {
  readonly duration: number;
  /** Returns the share of the shelf's shade that still falls on the book, 0..1. */
  sample(time: number, out: Pose): number;
}

const X = new Vector3(1, 0, 0);
const turn = new Quaternion();
const v = new Vector3();

export const smooth = (t: number): number => {
  const s = Math.min(1, Math.max(0, t));
  return s * s * (3 - 2 * s);
};
const smoother = (t: number): number => {
  const s = Math.min(1, Math.max(0, t));
  return s * s * s * (s * (6 * s - 15) + 10);
};

export interface Taking {
  size: BookSize;
  /** Where the book stands. */
  rest: Pose;
  /** Where it is to be held. */
  held: Pose;
  /** Out of the bookcase. */
  out: Vector3;
  /** Free height above the book, cm. */
  headroom: number;
  /** Stands spine out and upright, so that a hand takes it by the head. */
  upright: boolean;
  /** How far the book has already been eased out. */
  eased: number;
}

/** Seconds from the shelf to the hand. */
export const TAKE_SECONDS = 1.55;

/**
 * Takes a book the way a hand does: a finger on the head tips it forward over the front of its foot, it is
 * gripped by the sides and drawn clear, righting itself, and turns on the way to show its cover.
 */
export function taking(options: Taking): Motion {
  const { size, rest, held, out, headroom, upright, eased } = options;
  // The rear corner of the head rises as the book tips, and must pass under the shelf above.
  const most = Math.asin(Math.min(0.9, Math.max(0, headroom - 0.3) / size.width));
  const tilt = upright ? Math.min(0.3, most) : 0;
  const clear = size.width + 6;
  return {
    duration: TAKE_SECONDS,
    sample(time, result) {
      const t = time / TAKE_SECONDS;
      const tip = tilt * smooth(t / 0.24) * (1 - smooth((t - 0.3) / 0.28));
      const slide = eased + 1.6 * smooth(t / 0.24) + (clear - 1.6) * smooth((t - 0.2) / 0.42);
      result.quaternion.copy(rest.quaternion).multiply(turn.setFromAxisAngle(X, tip));
      // Pivot on the front edge of the foot.
      v.set(0, 0, size.width / 2);
      result.position.copy(rest.position).addScaledVector(out, slide);
      result.position.add(v.applyQuaternion(rest.quaternion));
      v.set(0, 0, -size.width / 2).applyQuaternion(result.quaternion);
      result.position.add(v);
      const carry = smoother((t - 0.36) / 0.64);
      if (carry > 0) {
        result.position.lerp(held.position, carry);
        result.quaternion.slerp(held.quaternion, smoother((t - 0.42) / 0.58));
      }
      return 1 - smooth((t - 0.15) / 0.35);
    },
  };
}

/** Plays a movement backwards. */
export function reversed(motion: Motion, seconds = motion.duration): Motion {
  return {
    duration: seconds,
    sample: (time, out) => motion.sample(motion.duration * (1 - time / seconds), out),
  };
}

/** Straight from one pose to the other, for readers who prefer little motion. */
export function gliding(from: Pose, to: Pose, seconds: number, shelter: [number, number]): Motion {
  const start = copyPose(from, pose());
  const end = copyPose(to, pose());
  return {
    duration: seconds,
    sample(time, out) {
      const t = smooth(time / seconds);
      out.position.lerpVectors(start.position, end.position, t);
      out.quaternion.slerpQuaternions(start.quaternion, end.quaternion, t);
      return shelter[0] + (shelter[1] - shelter[0]) * t;
    },
  };
}

/**
 * To another place on the shelves: out into the room, across, and in again.
 *
 * @param reach how far out the book travels, cm; books take different lanes so as not to collide
 */
export function moving(
  from: Pose,
  to: Pose,
  ways: { out: Vector3; back: Vector3 },
  reach: number,
  delay: number,
  seconds: number,
): Motion {
  const start = copyPose(from, pose());
  const end = copyPose(to, pose());
  const out = ways.out.clone().multiplyScalar(reach);
  const back = ways.back.clone().multiplyScalar(reach);
  return {
    duration: delay + seconds,
    sample(time, result) {
      const t = Math.max(0, time - delay) / seconds;
      const across = smoother((t - 0.22) / 0.56);
      result.position.lerpVectors(start.position, end.position, across);
      result.position.addScaledVector(out, smooth(t / 0.36) * (1 - across));
      result.position.addScaledVector(back, (1 - smooth((t - 0.64) / 0.36)) * across);
      result.quaternion.slerpQuaternions(start.quaternion, end.quaternion, across);
      return Math.max(1 - smooth(t / 0.3), smooth((t - 0.7) / 0.3));
    },
  };
}
