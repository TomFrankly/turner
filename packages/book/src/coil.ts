import type { BookDimensions } from '@turner/core';
import {
  boundEdge,
  coilOf,
  coverOffset,
  leafOffset,
  notebookBox,
} from '@turner/cover/notebook-size';
import type { BookPose } from './pose.ts';
import type { LeafCurves } from './stack-profile.ts';

/**
 * Geometry of a notebook bound with a coil, in cross-section.
 *
 * Leaves and covers are parallel planes, each at a fixed offset from the axis of the coil, and turn about that
 * axis with the wire running through their holes. A plane thus keeps its offset whichever way it lies, and
 * those lying in the same direction form a solid stack; nothing depends on how many are on either side.
 */

/** As `solvePose`. The hinges of both covers are the axis, which is also where the gutter is. */
export function solveCoilPose(
  d: BookDimensions,
  leavesTurned: number,
  frontOpen: number,
  backOpen: number,
  out: BookPose,
  cradle: number,
): BookPose {
  const { axis, slope } = notebookBox(d);
  const raised = cradle * Math.min(frontOpen, backOpen);
  out.leavesTurned = leavesTurned;
  out.tilt = out.round = 0;
  out.gutterX = out.leftHingeX = out.rightHingeX = 0;
  out.gutterY = out.leftHingeY = out.rightHingeY = axis.y;
  out.leftBoardAngle = -slope + frontOpen * (Math.PI + 2 * slope) - raised;
  out.rightBoardAngle = Math.PI + slope - backOpen * (Math.PI + 2 * slope) + raised;
  const ease = (t: number) => t * t * (3 - 2 * t);
  out.shiftX = -axis.x * (ease(frontOpen) - ease(backOpen));
  return out;
}

/**
 * Where the bound edge of a leaf in the air is, given the direction in which it leaves the coil. `right` and
 * `left` are the leaves between it and either cover, which need not add up while stacks settle.
 */
export function edgeInFlight(
  d: BookDimensions,
  pose: BookPose,
  angle: number,
  right: number,
  left: number,
  out: { x: number; y: number },
): void {
  const share = (1 + Math.cos(angle)) / 2;
  const offset =
    share * leafOffset(d, right * d.leafThickness) -
    (1 - share) * leafOffset(d, left * d.leafThickness);
  const along = boundEdge(d, offset);
  out.x = pose.gutterX + Math.cos(angle) * along - Math.sin(angle) * offset;
  out.y = pose.gutterY + Math.sin(angle) * along + Math.cos(angle) * offset;
}

/** As `layLeaf`: straight from the edge inside the coil, but for `curl`. */
export function layCoilLeaf(
  d: BookDimensions,
  pose: BookPose,
  mirror: 1 | -1,
  board: number,
  depth: number,
  curl: number,
  out: LeafCurves,
  at: number,
  points: number,
): void {
  const width = d.pageWidth;
  const offset = leafOffset(d, depth);
  const along = boundEdge(d, offset);
  let x = pose.gutterX * mirror + Math.cos(board) * along - Math.sin(board) * offset;
  let y = pose.gutterY + Math.sin(board) * along + Math.cos(board) * offset;
  const step = width / (points - 1);
  for (let i = 0; i < points; i++) {
    const u = i / (points - 1);
    if (i > 0) {
      const middle = u - 0.5 / (points - 1);
      const angle = board + curl * middle * middle;
      x += Math.cos(angle) * step;
      y += Math.sin(angle) * step;
    }
    const angle = board + curl * u * u;
    out.x[at + i] = x * mirror;
    out.y[at + i] = y;
    out.nx[at + i] = -Math.sin(angle) * mirror;
    out.ny[at + i] = Math.cos(angle);
    out.u[at + i] = u;
  }
}

/** A point on the middle of the wire at `angle` rad about the axis, from -π/2 at the bottom to 3π/2. */
export function wireAt(
  d: BookDimensions,
  hole: number,
  angle: number,
  out: { x: number; y: number; z: number },
): void {
  const { radius, pitch, holes, hole: size, wire } = coilOf(d);
  // Through the holes, wherever leaves may lie, a turn leans no more than they have room for along the spine;
  // it moves on to the next hole underneath.
  const lean = (size.height / 2 - wire) / 2;
  const free = Math.PI / 2 + Math.asin(coverOffset(d) / radius) + 0.15;
  const away = angle - Math.PI / 2;
  const past = Math.max(0, (Math.abs(away) - free) / (Math.PI - free));
  const along = lean * Math.min(1, Math.abs(away) / free) + (pitch / 2 - lean) * past * past;
  out.x = radius * Math.cos(angle);
  out.y = radius * Math.sin(angle);
  out.z = (hole - (holes - 1) / 2) * pitch + Math.sign(away) * along;
}
