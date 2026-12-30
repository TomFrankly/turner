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

/** Height of a desk, and how far its middle is behind the reader's eyes, cm. */
const TABLE = { height: 74, behind: 72, least: 330 };

/** Where the middle of a desk's top is: behind whoever looks at the cabinets, and out of the way of all drawers. */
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

/** How far an open folder in the air leans toward the reader. Notebooks still lie on it without slipping. */
export const TILT = MathUtils.degToRad(20);
/** Its middle above the foot of the drawer's face, and behind the front of that, cm: just clear of both. */
const HANGING = { above: 39, behind: 5 };
/** Where the reader is far from the drawer it comes toward them, a share of what is too far but no more than so, cm. */
const NEARER = { share: 0.5, most: 30 };

/** How the reader looks at an open folder: where in it, by how much down, and how much of it is seen. */
function folderLook(viewport: Viewport) {
  const aspect = aspectOf(viewport);
  return listIn(viewport) === 'below'
    ? { x: 0, y: -0.6, pitch: MathUtils.degToRad(54), extent: Math.max(54, 25 / aspect) }
    : { x: 1, y: 0.8, pitch: MathUtils.degToRad(50), extent: Math.max(34, 53 / aspect) };
}

/**
 * Where a folder hangs while it is open: over its drawer, near the line from the eyes of a reader who looks into that.
 *
 * @returns the plane of the folder: its middle, x to the right, y up the page and z out of it
 */
export function hangingAt(slot: Slot, viewport: Viewport): Pose {
  const { pitch, extent } = folderLook(viewport);
  const position = new Vector3(slot.x, faceFoot(slot.row) + HANGING.above, OUT - HANGING.behind);
  const eyes = standpoint(drawerView(slot, viewport, TRAY.length / 2), {
    position: new Vector3(),
    quaternion: new Quaternion(),
  }).position;
  const excess = eyes.distanceTo(position) - distanceOf(extent);
  const nearer = MathUtils.clamp(excess * NEARER.share, 0, NEARER.most);
  position.add(new Vector3(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(nearer));
  return { position, quaternion: new Quaternion().setFromAxisAngle(RIGHT, TILT - Math.PI / 2) };
}

/** From the middle of a hanging folder to its far edge, with the tab where that is, cm. */
export const farEdge = (viewport: Viewport): number =>
  listIn(viewport) === 'below' ? FOLDER.back + FOLDER.tab : FOLDER.width / 2;

/** Before an open folder. @param plane see `hangingAt` */
export function hangingView({ position, quaternion }: Pose, viewport: Viewport): View {
  const { x, y, pitch, extent } = folderLook(viewport);
  return {
    target: new Vector3(x, y, 0).applyQuaternion(quaternion).add(position),
    pitch,
    extent,
  };
}

/** Before notebooks that are flicked through, all of them in the picture, and the tabs beside them. @param frame the plane in which they stand */
export const flickView = (frame: Pose, viewport: Viewport): View => ({
  target: frame.position.clone().add(new Vector3(-6.4, 15, 0)),
  pitch: MathUtils.degToRad(26),
  extent: Math.max(44, 29.5 / aspectOf(viewport)),
});

/** Share of the picture that a notebook in the hand takes up at the most. */
const HELD = { height: 0.85, width: 0.8 };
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
const RIGHT = new Vector3(1, 0, 0);

/** Pose of a camera with the given view, in the frame of the cabinets. */
export function standpoint({ target, pitch, extent }: View, out: Pose): Pose {
  eye.set(0, Math.sin(pitch), Math.cos(pitch)).multiplyScalar(distanceOf(extent)).add(target);
  out.position.copy(eye);
  out.quaternion.setFromRotationMatrix(matrix.lookAt(eye, target, UP));
  return out;
}
