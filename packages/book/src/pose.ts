import type { BookDimensions } from '@turner/core';
import { isNotebook } from '@turner/cover/notebook-size';
import { solveCoilPose } from './coil.ts';

/**
 * Posture of the binding in cross-section (x right, y up; every z is alike).
 *
 * The spine is a straight line, as long as the page block is thick, joining the two board hinges. Leaves are bound along it in order, first leaf at the left hinge. Its `tilt` says how far
 * the block leans: +90° with the whole block standing on the back board, 0 when the spine lies flat
 * on the desk between equal stacks, -90° with the block on the front board.
 */
export interface BookPose {
  /** Leaves on the left, fractional while the binding is easing between positions. */
  leavesTurned: number;
  /** Radians. */
  tilt: number;
  /** Direction from hinge to fore-edge, counter-clockwise from +x, radians. */
  leftBoardAngle: number;
  rightBoardAngle: number;
  leftHingeX: number;
  leftHingeY: number;
  rightHingeX: number;
  rightHingeY: number;
  /** How far the bound edges bulge out of the spine line, at its middle. Negative when thrown up. */
  round: number;
  /** Where the visible spread meets. */
  gutterX: number;
  gutterY: number;
  /** Offset that keeps the closed book, or the open spread, centred on the origin. */
  shiftX: number;
}

/** Slack between board and block, taken up by endpapers and jacket flaps. */
export const BOARD_GAP = 0.03;
/** Spine line to the near edge of the board: the French groove. */
export const GROOVE = 0.55;
const JACKET_CLEARANCE = 0.035;
const CLOSED_ROUND = 0.3;
const OPEN_ROUND = -0.35;

/**
 * Boards overhang the leaves. Without an overhang a book is a pamphlet: leaves folded into a card cover and
 * stapled, with no groove along the spine, no headbands, and a back only as round as the leaves are thick.
 */
export function hasBoards(d: BookDimensions): boolean {
  return d.boardSquare > 0;
}

/** How far the folded leaves of a pamphlet round its back, per centimetre of thickness. */
export const FOLD_ROUND = 0.35;

export function blockThickness(d: BookDimensions): number {
  return d.leafCount * d.leafThickness;
}

/** Hinge to fore-edge of a board. */
export function boardReach(d: BookDimensions): number {
  return d.pageWidth + d.boardSquare;
}

/** Height of the hinge that carries the weight. */
export function baseHeight(d: BookDimensions): number {
  return d.boardThickness + JACKET_CLEARANCE;
}

/** Spine tilt when the book lies open with `leavesTurned` leaves on the left. */
export function openTilt(d: BookDimensions, leavesTurned: number): number {
  const lean = 1 - (2 * leavesTurned) / Math.max(1, d.leafCount);
  return (Math.sign(lean) * Math.PI * Math.abs(lean) ** 1.6) / 2;
}

const gutter = { x: 0, y: 0 };

/** Where a leaf is bound: `across` runs from 0 at the back board's hinge to 1 at the front one's. */
export function spinePoint(
  d: BookDimensions,
  pose: BookPose,
  across: number,
  out: { x: number; y: number },
): void {
  const sin = Math.sin(pose.tilt);
  const cos = Math.cos(pose.tilt);
  const along = BOARD_GAP + blockThickness(d) * across;
  const bulge = pose.round * 4 * across * (1 - across);
  out.x = pose.rightHingeX - cos * along - sin * bulge;
  out.y = pose.rightHingeY + sin * along - cos * bulge;
}

/**
 * Solves the posture. `frontOpen` and `backOpen` run from 0 (cover shut on the block) to 1 (resting
 * on the desk); at most one of them may be below 1. `cradle` is the angle, radians, by which the hands
 * holding a book in the air raise each open board above the level.
 */
export function solvePose(
  d: BookDimensions,
  leavesTurned: number,
  frontOpen: number,
  backOpen: number,
  out: BookPose = {} as BookPose,
  cradle = 0,
): BookPose {
  if (isNotebook(d)) return solveCoilPose(d, leavesTurned, frontOpen, backOpen, out, cradle);
  const half = Math.PI / 2;
  const T = blockThickness(d);
  const span = T + 2 * BOARD_GAP;
  const base = baseHeight(d);
  let tilt = openTilt(d, leavesTurned);
  // While a cover shuts, the spine is carried round until the block stands on the other board.
  if (frontOpen < 1) tilt = half + (tilt - half) * frontOpen;
  else if (backOpen < 1) tilt = -half + (tilt + half) * backOpen;

  const sin = Math.sin(tilt);
  const cos = Math.cos(tilt);
  const left = leavesTurned * d.leafThickness;
  const right = T - left;
  out.leavesTurned = leavesTurned;
  out.tilt = tilt;
  out.rightHingeX = (right + BOARD_GAP) * cos;
  out.leftHingeX = -(left + BOARD_GAP) * cos;
  out.rightHingeY = sin >= 0 ? base : base - span * sin;
  out.leftHingeY = sin >= 0 ? base + span * sin : base;

  // An open board whose hinge is raised slopes down until its fore-edge meets the desk.
  const slope = Math.asin(Math.min(1, (span * Math.abs(sin)) / boardReach(d)));
  const raised = cradle * Math.min(frontOpen, backOpen);
  out.leftBoardAngle = frontOpen * (Math.PI + (sin > 0 ? slope : 0) - raised);
  out.rightBoardAngle = (1 - backOpen) * Math.PI - backOpen * (sin < 0 ? slope : 0) + raised;

  out.round = OPEN_ROUND + (CLOSED_ROUND - OPEN_ROUND) * sin * sin;
  if (!hasBoards(d)) out.round *= T;
  spinePoint(d, out, T > 0 ? right / T : 0, gutter);
  out.gutterX = gutter.x;
  out.gutterY = gutter.y;

  const ease = (t: number) => t * t * (3 - 2 * t);
  out.shiftX = (boardReach(d) / 2) * (ease(frontOpen) - ease(backOpen));
  return out;
}
