import type { BookDimensions } from '@turner/core';
import { BOARD_GAP, blockThickness, boardReach, type BookPose } from './pose.ts';

/** Points spent on the bend at the gutter, and on the rest of the leaf. */
const BEND_POINTS = 22;
const FLAT_POINTS = 26;
const BEND_QUADRATURE = 12;
const HEIGHT_SAMPLES = 512;

/** Direction of a leaf along its bend: 1 at the spine easing to 0, with no jump in curvature. */
function bend(t: number): number {
  return t >= 1 ? 0 : (1 - t) * (1 - t) * (1 + 2 * t);
}

/** Slope of t²(1-t)⁴, normalised to a peak of 1 at t = 1/3. */
function swellSlope(t: number): number {
  const r = 1 - t;
  return 45.56 * t * r * r * r * (2 - 6 * t);
}

/**
 * Cross-section of the leaves lying on one board.
 *
 * Every leaf leaves the spine at right angles, bends through the angle between spine and board, and
 * then runs parallel to the board at its own depth in the stack. The length of the bend follows from
 * that depth, so successive leaves nest without crossing, and since all leaves are equally long the
 * fore-edge fans out by itself.
 *
 * Curves are stored per layer, from the board (layer 0) to the visible page (the last layer).
 */
export class StackProfile {
  readonly columns = BEND_POINTS + FLAT_POINTS + 1;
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

  update(pose: BookPose): void {
    const { dimensions: d, mirror, layers } = this;
    const total = blockThickness(d);
    const isLeft = mirror < 0;
    const leaves = isLeft ? pose.leavesTurned : d.leafCount - pose.leavesTurned;
    this.thickness = leaves * d.leafThickness;
    const tilt = pose.tilt * mirror;
    const board = isLeft ? Math.PI - pose.leftBoardAngle : pose.rightBoardAngle;
    const hingeX = (isLeft ? pose.leftHingeX : pose.rightHingeX) * mirror;
    const hingeY = isLeft ? pose.leftHingeY : pose.rightHingeY;
    const sin = Math.sin(tilt);
    const cos = Math.cos(tilt);
    const boardNormalX = -Math.sin(board);
    const boardNormalY = Math.cos(board);
    const turn = Math.PI / 2 - tilt - board;

    let integral = 0;
    for (let i = 0; i < BEND_QUADRATURE; i++) {
      integral += Math.sin(turn * bend((i + 0.5) / BEND_QUADRATURE)) / BEND_QUADRATURE;
    }

    for (let layer = 0; layer < layers; layer++) {
      const depth = (this.thickness * layer) / (layers - 1);
      const across = total > 0 ? depth / total : 0;
      const bulge = pose.round * 4 * across * (1 - across);
      const bound = depth + BOARD_GAP;
      let px = hingeX - cos * bound - sin * bulge;
      let py = hingeY + sin * bound - cos * bulge;
      const start = (px - hingeX) * boardNormalX + (py - hingeY) * boardNormalY;
      const rise = bound - start;
      const length = Math.min(
        d.pageWidth * 0.8,
        Math.max(0.03, Math.abs(integral) > 1e-4 ? rise / integral : 0),
      );
      // Paper resists lying flat: leaves arch up a little beyond the bend, more so near the top.
      const openness = Math.sin(Math.min(Math.PI, Math.max(0, turn)) / 2) ** 2;
      const swell = 0.26 * openness * (depth / (depth + 0.5)) * across;

      let s = 0;
      const base = layer * this.columns;
      for (let i = 0; i < this.columns; i++) {
        const next =
          i <= BEND_POINTS
            ? (length * i) / BEND_POINTS
            : length + (d.pageWidth - length) * ((i - BEND_POINTS) / FLAT_POINTS);
        const step = next - s;
        if (step > 0) {
          const angle = this.angleAt(s + step / 2, board, turn, length, swell);
          px += Math.cos(angle) * step;
          py += Math.sin(angle) * step;
        }
        s = next;
        const angle = this.angleAt(s, board, turn, length, swell);
        this.x[base + i] = px * mirror;
        this.y[base + i] = py;
        this.nx[base + i] = -Math.sin(angle) * mirror;
        this.ny[base + i] = Math.cos(angle);
        this.u[base + i] = s / d.pageWidth;
      }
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

  private get extent(): number {
    return boardReach(this.dimensions) + blockThickness(this.dimensions);
  }

  private angleAt(s: number, board: number, turn: number, length: number, swell: number): number {
    const width = this.dimensions.pageWidth;
    return board + turn * bend(s / length) + (swell * swellSlope(s / width)) / width;
  }

  private sampleHeights(): void {
    const { heights, x, y, top, columns, extent } = this;
    heights.fill(-Infinity);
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
