import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import { CARD } from './joinery.ts';
import {
  CABINET,
  type CabinetPlan,
  FACE,
  faceFoot,
  FOLDER,
  legible,
  MARGIN,
  type Slot,
  TRAVEL,
  TRAY,
  type Viewport,
} from './layout.ts';
import { LARGEST } from './notes.ts';
import { FACING } from './spots.ts';

export const FIELD_OF_VIEW = 34;
const SPREAD = Math.tan(MathUtils.degToRad(FIELD_OF_VIEW / 2));

/** Where the camera looks, and from where. It never leans sideways. */
export interface View {
  target: Vector3;
  /** How far it looks down, radians. */
  pitch: number;
  /** Height of the picture at the target, cm. */
  extent: number;
}

export const distanceOf = (extent: number): number => extent / (2 * SPREAD);

const aspectOf = ({ width, height }: Viewport) => width / height;

/** z of the inside of the face of a drawer that is all the way out. */
export const OUT = CABINET.depth + TRAVEL;

const LOOKING_DOWN = MathUtils.degToRad(43);
const READING = MathUtils.degToRad(27);

/** Before the cabinets. All of them, or as many as can be read. */
export function roomView(plan: CabinetPlan, viewport: Viewport, along = 0): View {
  const across = (plan.width * MARGIN.beside) / aspectOf(viewport);
  const tall = plan.height * MARGIN.above;
  const extent = Math.max(tall, Math.min(across, Math.max(tall, legible(viewport))));
  const reach = roomReach(plan, viewport, extent);
  // A low cabinet stands toward the foot of a tall picture.
  const air = extent - plan.height;
  return {
    target: new Vector3(
      MathUtils.clamp(along, -reach, reach),
      plan.height / 2 + Math.min(air * 0.16, 22),
      CABINET.depth,
    ),
    pitch: 0.1,
    extent,
  };
}

/** How far to either side there is something to see. */
export function roomReach(plan: CabinetPlan, viewport: Viewport, extent: number): number {
  return Math.max(0, (plan.width + 12 - extent * aspectOf(viewport)) / 2);
}

/** Height of the table that folders are laid on, and how far its middle is behind the reader's eyes, cm. */
const TABLE = { height: 74, behind: 72, least: 330 };

/** Where the middle of the table top is: behind whoever looks at the cabinets, and out of the way of all drawers. */
export function tableAt(plan: CabinetPlan, viewport: Viewport): Vector3 {
  const { target, pitch, extent } = roomView(plan, viewport);
  const eyes = target.z + distanceOf(extent) * Math.cos(pitch);
  return new Vector3(0, TABLE.height, Math.max(TABLE.least, eyes + TABLE.behind));
}

/** Close to the card of a drawer. @param card its middle */
export function labelView(card: Vector3, viewport: Viewport): View {
  const aspect = aspectOf(viewport);
  const extent = Math.max(24, (CARD.width + 5) / aspect);
  // On a phone the lower half is behind the keyboard.
  const lower = aspect < 0.8 ? 0.2 * extent : 1;
  return { target: card.clone().add(new Vector3(0, -lower, 0)), pitch: 0.05, extent };
}

/** Over an open drawer. @param along distance of what is looked at from the inside of its face, cm */
export function drawerView(slot: Slot, viewport: Viewport, along: number): View {
  const extent = Math.max(58, (CABINET.width * 1.04) / aspectOf(viewport));
  const middle = TRAY.length / 2;
  return {
    target: new Vector3(
      slot.x,
      faceFoot(slot.row) + FOLDER.back - 3,
      OUT - middle - (along - middle) * 0.3 - 3 - (extent - 58) * 0.12,
    ),
    pitch: LOOKING_DOWN,
    extent,
  };
}

/** Pictures that are narrower than this have the list below the pile, not beside it. */
const TALL = 0.95;

export const listIn = (viewport: Viewport): 'beside' | 'below' =>
  aspectOf(viewport) < TALL ? 'below' : 'beside';

/** Over an open folder on the table. @param table its middle */
export function laidView(table: Vector3, viewport: Viewport): View {
  const aspect = aspectOf(viewport);
  if (listIn(viewport) === 'below')
    return {
      target: table.clone().add(new Vector3(0, 0, 0.6)),
      pitch: MathUtils.degToRad(74),
      extent: Math.max(50, 28.4 / aspect),
    };
  return {
    target: table.clone().add(new Vector3(0.6, 0, 0)),
    pitch: MathUtils.degToRad(68),
    extent: Math.max(41, 53 / aspect),
  };
}

/** Between two views. */
export const between = (from: View, to: View, share: number): View => ({
  target: from.target.clone().lerp(to.target, share),
  pitch: MathUtils.lerp(from.pitch, to.pitch, share),
  extent: MathUtils.lerp(from.extent, to.extent, share),
});

/** Before notebooks that are flicked through. @param frame the plane in which they stand */
export const flickView = (frame: Pose, viewport: Viewport): View => ({
  target: frame.position.clone().add(new Vector3(0, 11, 0)),
  pitch: MathUtils.degToRad(31),
  extent: Math.max(45, 30 / aspectOf(viewport)),
});

/** Share of the picture that a notebook in the hand takes up at the most. */
const HELD = { height: 0.7, width: 0.72 };
const heldAt = ({ width, height }: BookSize, aspect: number): number =>
  distanceOf(Math.max(height / HELD.height, width / (HELD.width * aspect)));

/** Where a notebook is held up to a camera: its cover turned to the reader, with a little of the coil's side showing. */
export function heldBefore(camera: Pose, size: BookSize, aspect: number): Pose {
  const quaternion = new Quaternion()
    .setFromAxisAngle(UP, 0.22)
    .premultiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.05))
    .multiply(FACING)
    .premultiply(camera.quaternion);
  const position = new Vector3(0, -size.height / 2, 0)
    .applyQuaternion(quaternion)
    .add(new Vector3(0, 0, -heldAt(size, aspect)).applyQuaternion(camera.quaternion))
    .add(camera.position);
  return { position, quaternion };
}

const eye = new Vector3();
const matrix = new Matrix4();
const UP = new Vector3(0, 1, 0);

/** Pose of a camera with the given view, in the frame of the cabinets. */
export function standpoint({ target, pitch, extent }: View, out: Pose): Pose {
  eye.set(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(distanceOf(extent)).add(target);
  out.position.copy(eye);
  out.quaternion.setFromRotationMatrix(matrix.lookAt(eye, target, UP));
  return out;
}
