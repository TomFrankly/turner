import type { BookcasePlacement, BookPlacement, BookSize } from '@turner/core';
import { Matrix4, Quaternion, Vector3 } from 'three';

/**
 * Where a book is. The axes are those of a book standing on a shelf: the origin is the centre of its
 * foot, +x is the way the front cover faces, +y runs up to the head and +z out through the spine.
 */
export interface Pose {
  position: Vector3;
  quaternion: Quaternion;
}

export const pose = (): Pose => ({ position: new Vector3(), quaternion: new Quaternion() });

export function copyPose(from: Pose, to: Pose): Pose {
  to.position.copy(from.position);
  to.quaternion.copy(from.quaternion);
  return to;
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const q = new Quaternion();
const v = new Vector3();

/** Thickness of the ledge of a stand, which raises a book shown face out. */
export const LEDGE = 0.36;

/** Turns a book standing spine out so that its front cover looks along +z. */
const FACE_OUT = new Quaternion().setFromAxisAngle(Y, -Math.PI / 2);

/** The direction out of a bookcase, into the room. */
export function outward(bookcase: BookcasePlacement, out = new Vector3()): Vector3 {
  return out.set(Math.sin(bookcase.rotation), 0, Math.cos(bookcase.rotation));
}

/**
 * A book at rest on its shelf.
 *
 * @param extraLean added to the placement's own lean, radians, positive to the right
 */
export function restPose(
  placement: BookPlacement,
  bookcase: BookcasePlacement,
  out: Pose,
  extraLean = 0,
): Pose {
  const faceOut = placement.display === 'cover';
  out.position.set(placement.x, placement.y + (faceOut ? LEDGE : 0), placement.z);
  out.quaternion.identity();
  if (faceOut) {
    out.quaternion.setFromAxisAngle(X, -placement.recline).multiply(FACE_OUT);
  } else {
    if (placement.lean) out.quaternion.setFromAxisAngle(Z, -placement.lean);
    if (extraLean) tipSideways(out, placement.size.thickness, extraLean);
  }
  q.setFromAxisAngle(Y, bookcase.rotation);
  out.position.applyQuaternion(q);
  out.position.x += bookcase.x;
  out.position.z += bookcase.z;
  out.quaternion.premultiply(q);
  return out;
}

/** Leans an upright book about the edge of its foot that it would pivot on. */
function tipSideways(target: Pose, thickness: number, lean: number): void {
  const side = (Math.sign(lean) * thickness) / 2;
  v.set(side, 0, 0).applyQuaternion(target.quaternion);
  target.position.add(v);
  target.quaternion.multiply(q.setFromAxisAngle(Z, -lean));
  v.set(-side, 0, 0).applyQuaternion(target.quaternion);
  target.position.add(v);
}

/**
 * Rotation from the axes of a `BookObject` (+x to the fore-edge, +y out of the front cover, +z to the
 * foot) to those of a standing book.
 */
const LYING_TO_STANDING = new Quaternion().setFromRotationMatrix(
  new Matrix4().makeBasis(new Vector3(0, 0, -1), new Vector3(1, 0, 0), new Vector3(0, -1, 0)),
);
const STANDING_TO_LYING = LYING_TO_STANDING.clone().invert();

/** The pose of a `BookObject` that coincides with a standing book: its origin is under the back cover. */
export function toReader(standing: Pose, size: BookSize, out: Pose = pose()): Pose {
  v.set(-size.thickness / 2, size.height / 2, 0).applyQuaternion(standing.quaternion);
  out.position.copy(standing.position).add(v);
  out.quaternion.copy(standing.quaternion).multiply(LYING_TO_STANDING);
  return out;
}

/** The inverse of `toReader`. */
export function fromReader(lying: Pose, size: BookSize, out: Pose = pose()): Pose {
  out.quaternion.copy(lying.quaternion).multiply(STANDING_TO_LYING);
  v.set(-size.thickness / 2, size.height / 2, 0).applyQuaternion(out.quaternion);
  out.position.copy(lying.position).sub(v);
  return out;
}
