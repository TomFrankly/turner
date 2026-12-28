import type { BookDimensions } from '@turner/core';
import { coilOf, isNotebook } from '@turner/cover/notebook-size';
import { layCoilLeaf } from './coil.ts';
import { BOARD_GAP, blockThickness, boardReach, type BookPose } from './pose.ts';

/** Points spent on the bend at the gutter, and on the rest of the leaf. */
const BEND_POINTS = 22;
const FLAT_POINTS = 26;
const BEND_QUADRATURE = 12;
const HEIGHT_SAMPLES = 512;
/** Points along each leaf. */
export const LEAF_POINTS = BEND_POINTS + FLAT_POINTS + 1;

/** Direction of a leaf along its bend: 1 at the spine easing to 0, with no jump in curvature. */
function bend(t: number): number {
  return t >= 1 ? 0 : (1 - t) * (1 - t) * (1 + 2 * t);
}

/** Slope of t²(1-t)⁴, normalised to a peak of 1 at t = 1/3. */
function swellSlope(t: number): number {
  const r = 1 - t;
  return 45.56 * t * r * r * r * (2 - 6 * t);
}

/** Where `layLeaf` writes: points, unit normals on the upper side, and distance from the spine, 0..1. */
export interface LeafCurves {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly u: Float32Array;
}

/**
 * Cross-section of one bound leaf, `depth` cm from a board at the angle `board`. It leaves the spine at right
 * angles, bends through the angle between spine and board, and runs on parallel to the board. `curl` turns
 * its outer part further from the board, by that many radians at the fore-edge.
 *
 * `mirror` is 1 for leaves counted from the back board and -1 for those counted from the front one, whose
 * angles are measured from the left. Both agree on a leaf at right angles to the spine.
 */
export function layLeaf(
  d: BookDimensions,
  pose: BookPose,
  mirror: 1 | -1,
  board: number,
  depth: number,
  curl: number,
  out: LeafCurves,
  at: number,
): void {
  if (isNotebook(d)) {
    layCoilLeaf(d, pose, mirror, board, depth, curl, out, at, LEAF_POINTS);
    return;
  }
  const total = blockThickness(d);
  const width = d.pageWidth;
  const tilt = pose.tilt * mirror;
  const hingeX = (mirror < 0 ? pose.leftHingeX : pose.rightHingeX) * mirror;
  const hingeY = mirror < 0 ? pose.leftHingeY : pose.rightHingeY;
  const sin = Math.sin(tilt);
  const cos = Math.cos(tilt);
  const turn = Math.PI / 2 - tilt - board;
  let integral = 0;
  for (let i = 0; i < BEND_QUADRATURE; i++) {
    integral += Math.sin(turn * bend((i + 0.5) / BEND_QUADRATURE)) / BEND_QUADRATURE;
  }

  const across = total > 0 ? depth / total : 0;
  const bulge = pose.round * 4 * across * (1 - across);
  const bound = depth + BOARD_GAP;
  let px = hingeX - cos * bound - sin * bulge;
  let py = hingeY + sin * bound - cos * bulge;
  const start = (py - hingeY) * Math.cos(board) - (px - hingeX) * Math.sin(board);
  const rise = bound - start;
  const length = Math.min(
    width * 0.8,
    Math.max(0.03, Math.abs(integral) > 1e-4 ? rise / integral : 0),
  );
  // Paper resists lying flat: leaves arch up a little beyond the bend, more so near the top.
  const openness = Math.sin(Math.min(Math.PI, Math.max(0, turn)) / 2) ** 2;
  const swell = 0.26 * openness * (depth / (depth + 0.5)) * across;
  const angleAt = (s: number) =>
    board +
    turn * bend(s / length) +
    (swell * swellSlope(s / width)) / width +
    curl * (s / width) * (s / width);

  let s = 0;
  for (let i = 0; i < LEAF_POINTS; i++) {
    const next =
      i <= BEND_POINTS
        ? (length * i) / BEND_POINTS
        : length + (width - length) * ((i - BEND_POINTS) / FLAT_POINTS);
    const step = next - s;
    if (step > 0) {
      const angle = angleAt(s + step / 2);
      px += Math.cos(angle) * step;
      py += Math.sin(angle) * step;
    }
    s = next;
    const angle = angleAt(s);
    out.x[at + i] = px * mirror;
    out.y[at + i] = py;
    out.nx[at + i] = -Math.sin(angle) * mirror;
    out.ny[at + i] = Math.cos(angle);
    out.u[at + i] = s / width;
  }
}

/**
 * Cross-section of the leaves lying on one board.
 *
 * The length of a leaf's bend follows from its depth in the stack, so successive leaves nest without
 * crossing, and since all leaves are equally long the fore-edge fans out by itself.
 *
 * Curves are stored per layer, from the board (layer 0) to the visible page (the last layer).
 */
export class StackProfile {
  readonly columns = LEAF_POINTS;
  readonly layers: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  /** Unit normal on the visible side. */
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  /** Distance from the spine along the leaf, 0..1. */
  readonly u: Float32Array;
  thickness = 0;

  private readonly dimensions: BookDimensions;
  /** -1 for the left-hand stack, which is solved as the mirror image of a right-hand one. */
  private readonly mirror: 1 | -1;
  private readonly heights = new Float32Array(HEIGHT_SAMPLES);
  private highest = -Infinity;

  constructor(dimensions: BookDimensions, side: 'left' | 'right', layers = 10) {
    this.dimensions = dimensions;
    this.mirror = side === 'left' ? -1 : 1;
    this.layers = layers;
    const count = layers * this.columns;
    this.x = new Float32Array(count);
    this.y = new Float32Array(count);
    this.nx = new Float32Array(count);
    this.ny = new Float32Array(count);
    this.u = new Float32Array(count);
  }

  /** Index of the first point of the visible page. */
  get top(): number {
    return (this.layers - 1) * this.columns;
  }

  /** Lays `leaves` leaves on the board, by default as many as the posture says lie on this side. */
  update(pose: BookPose, leaves?: number): void {
    const { dimensions: d, mirror, layers } = this;
    const isLeft = mirror < 0;
    leaves ??= isLeft ? pose.leavesTurned : d.leafCount - pose.leavesTurned;
    this.thickness = leaves * d.leafThickness;
    const board = isLeft ? Math.PI - pose.leftBoardAngle : pose.rightBoardAngle;
    for (let layer = 0; layer < layers; layer++) {
      const depth = (this.thickness * layer) / (layers - 1);
      layLeaf(d, pose, mirror, board, depth, 0, this, layer * this.columns);
    }
    this.sampleHeights();
  }

  /** Height of the visible page above the desk at `x`, or -Infinity where there is none. */
  heightAt(x: number): number {
    const f = ((x + this.extent) / (2 * this.extent)) * (HEIGHT_SAMPLES - 1);
    if (f < 0 || f >= HEIGHT_SAMPLES - 1) return -Infinity;
    const i = Math.floor(f);
    const a = this.heights[i]!;
    const b = this.heights[i + 1]!;
    if (a === -Infinity || b === -Infinity) return Math.max(a, b);
    return a + (b - a) * (f - i);
  }

  /** Writes the point of the visible page at `u` (0 spine, 1 fore-edge) as x, y. */
  pointAt(u: number, out: { x: number; y: number }): void {
    const top = this.top;
    let i = 1;
    while (i < this.columns - 1 && this.u[top + i]! < u) i++;
    const a = top + i - 1;
    const b = top + i;
    const span = this.u[b]! - this.u[a]!;
    const t = span > 0 ? (u - this.u[a]!) / span : 0;
    out.x = this.x[a]! + (this.x[b]! - this.x[a]!) * t;
    out.y = this.y[a]! + (this.y[b]! - this.y[a]!) * t;
  }

  /** Height of the highest point of the visible page. */
  get peak(): number {
    return this.highest;
  }

  /** The point of the visible page nearest to (x, y), and its upward normal there. */
  nearest(x: number, y: number, out: { x: number; y: number; nx: number; ny: number }): void {
    const { top, columns } = this;
    // It is no further than the point straight above or below, give or take the coarseness of the samples.
    let least = (Math.abs(this.heightAt(x) - y) + 0.05) ** 2;
    for (let i = top; i < top + columns - 1; i++) {
      const ax = this.x[i]!;
      const ay = this.y[i]!;
      const ex = this.x[i + 1]! - ax;
      const aside = Math.max(Math.min(ax, ax + ex) - x, x - Math.max(ax, ax + ex), 0);
      if (aside * aside >= least) continue;
      const ey = this.y[i + 1]! - ay;
      const along = ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1);
      const t = Math.min(1, Math.max(0, along));
      const px = ax + ex * t;
      const py = ay + ey * t;
      const distance = (x - px) ** 2 + (y - py) ** 2;
      if (distance >= least) continue;
      least = distance;
      out.x = px;
      out.y = py;
      out.nx = this.nx[i]! + (this.nx[i + 1]! - this.nx[i]!) * t;
      out.ny = this.ny[i]! + (this.ny[i + 1]! - this.ny[i]!) * t;
    }
  }

  private get extent(): number {
    const d = this.dimensions;
    return boardReach(d) + (isNotebook(d) ? coilOf(d).radius : blockThickness(d));
  }

  private sampleHeights(): void {
    const { heights, x, y, top, columns, extent } = this;
    heights.fill(-Infinity);
    this.highest = -Infinity;
    for (let i = top; i < top + columns; i++) this.highest = Math.max(this.highest, y[i]!);
    const scale = (HEIGHT_SAMPLES - 1) / (2 * extent);
    for (let i = 0; i < columns - 1; i++) {
      let a = (x[top + i]! + extent) * scale;
      let b = (x[top + i + 1]! + extent) * scale;
      let ya = y[top + i]!;
      let yb = y[top + i + 1]!;
      if (a > b) {
        [a, b] = [b, a];
        [ya, yb] = [yb, ya];
      }
      for (
        let k = Math.max(0, Math.ceil(a));
        k <= Math.min(HEIGHT_SAMPLES - 1, Math.floor(b));
        k++
      ) {
        const h = b > a ? ya + ((yb - ya) * (k - a)) / (b - a) : Math.max(ya, yb);
        if (h > heights[k]!) heights[k] = h;
      }
    }
  }
}
