import type { BookSize } from '@turner/core';
import { type Box3, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';

/**
 * Where a closed book is. The axes are those of `@turner/core`: +x runs from the spine to the fore-edge,
 * +y out of the front cover and +z to the foot. `position` is the middle of the back cover.
 */
export interface ClosedBookPose {
  position: Vector3;
  quaternion: Quaternion;
  /** Outer size, cm. A book of another size is stretched to it while it is there. */
  size: BookSize;
}

/** As much of a `BookObject` as placing it takes. */
export interface PlaceableBook {
  readonly closedBounds: Box3;
  position: Vector3;
  quaternion: Quaternion;
  scale: Vector3;
}

export const newPose = (): ClosedBookPose => ({
  position: new Vector3(),
  quaternion: new Quaternion(),
  size: { width: 1, height: 1, thickness: 1 },
});

export function copyPose(from: ClosedBookPose, to: ClosedBookPose): ClosedBookPose {
  to.position.copy(from.position);
  to.quaternion.copy(from.quaternion);
  Object.assign(to.size, from.size);
  return to;
}

/** Carries a pose through a rigid transformation. */
export function transformPose(pose: ClosedBookPose, by: Matrix4): ClosedBookPose {
  by.decompose(origin, turn, scale);
  pose.position.applyMatrix4(by);
  pose.quaternion.premultiply(turn).normalize();
  return pose;
}

/**
 * Puts a closed book where `pose` says, in the space of its parent. A book shut over its last page lies
 * face down, half a turn about the spine from one shut over the first; `faceDown` allows for that.
 */
export function placeClosed(book: PlaceableBook, pose: ClosedBookPose, faceDown: boolean): void {
  const { min, max } = book.closedBounds;
  const { width, height, thickness } = pose.size;
  book.scale.set(width / (max.x - min.x), thickness / (max.y - min.y), height / (max.z - min.z));
  book.quaternion.copy(pose.quaternion);
  if (faceDown) book.quaternion.multiply(HALF_TURN);
  backCover(book, faceDown, origin);
  book.position.copy(pose.position).add(origin.applyQuaternion(pose.quaternion));
}

/** The inverse of `placeClosed`: where a closed book is. */
export function poseOf(
  book: PlaceableBook,
  faceDown: boolean,
  out: ClosedBookPose,
): ClosedBookPose {
  const { min, max } = book.closedBounds;
  out.size.width = book.scale.x * (max.x - min.x);
  out.size.thickness = book.scale.y * (max.y - min.y);
  out.size.height = book.scale.z * (max.z - min.z);
  out.quaternion.copy(book.quaternion);
  if (faceDown) out.quaternion.multiply(HALF_TURN_BACK);
  backCover(book, faceDown, origin);
  out.position.copy(book.position).sub(origin.applyQuaternion(out.quaternion));
  return out;
}

/** From the middle of the back cover to the book's own origin, along the axes of the pose. */
function backCover(book: PlaceableBook, faceDown: boolean, out: Vector3): void {
  const { min, max } = book.closedBounds;
  out.set(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2);
  // The spine side changes over about x = 0, and top and bottom about the middle of the thickness.
  if (faceDown) out.y = max.y;
  out.multiply(book.scale);
}

const HALF_TURN = new Quaternion(0, 0, 1, 0);
const LONG_AXIS = new Vector3(0, 0, 1);
const HALF_TURN_BACK = HALF_TURN.clone().invert();
const origin = new Vector3();
const scale = new Vector3();
const turn = new Quaternion();

/** Turns a closed book over about its long axis, as when looking at the back cover. */
export function turnPose(pose: ClosedBookPose, angle: number): ClosedBookPose {
  const half = pose.size.thickness / 2;
  pose.position.add(origin.set(0, half, 0).applyQuaternion(pose.quaternion));
  pose.quaternion.multiply(turn.setFromAxisAngle(LONG_AXIS, angle));
  pose.position.sub(origin.set(0, half, 0).applyQuaternion(pose.quaternion));
  return pose;
}

/** Where a closed book lies when it is put down, front cover up, at the origin of `anchor`. */
export function deskPose(
  book: Pick<PlaceableBook, 'closedBounds'>,
  anchor: Object3D,
): ClosedBookPose {
  anchor.updateWorldMatrix(true, false);
  const at = { closedBounds: book.closedBounds, ...HOME };
  return transformPose(poseOf(at, false, newPose()), anchor.matrixWorld);
}

/** A book by itself, as its parent has it. */
export const HOME = {
  position: new Vector3(),
  quaternion: new Quaternion(),
  scale: new Vector3(1, 1, 1),
};
