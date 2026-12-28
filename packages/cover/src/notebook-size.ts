import type { BookDimensions } from '@turner/core';

/** A spiral-bound notebook: covers without a spine, and leaves that turn on a plastic coil. */
export interface NotebookDimensions extends BookDimensions {
  readonly binding: 'coil';
}

/** The plastic coil and the holes that it runs through, cm. */
export interface Coil {
  /** From its axis to the middle of the wire. */
  radius: number;
  /** Half the thickness of the wire. */
  wire: number;
  /** Middle of the holes to the bound edge of leaves and covers. */
  inset: number;
  /** Holes are oblong, longer away from the spine than along it. */
  hole: { width: number; height: number };
  /** Along the spine from hole to hole. */
  pitch: number;
  holes: number;
}

/** About A5. */
export const NOTEBOOK_PAGE = { width: 14.8, height: 21 } as const;
/** Leaves of 90 gsm. */
const LEAF = 0.0108;
/** Polypropylene sheet of 0.6 mm. */
const COVER = 0.06;
/** Rounded corners of the covers just hide the square ones of the leaves. */
const OVERHANG = 0.1;
export const COVER_CORNER = 0.3;

const WIRE = 0.1;
const INSET = 0.42;
const HOLE = { width: 0.46, height: 0.42 };
const PITCH = 0.85;
/** Least radius: the bound edges of leaves on either side must not meet inside the coil. */
const SMALLEST = 0.52;
/** Radius of the coil over the thickness of what it holds. */
const ROOMY = 0.7;

export function notebookDimensions(
  leafCount: number,
  page: { width: number; height: number } = NOTEBOOK_PAGE,
): NotebookDimensions {
  return {
    binding: 'coil',
    pageWidth: page.width,
    pageHeight: page.height,
    leafCount,
    leafThickness: LEAF,
    boardThickness: COVER,
    boardSquare: OVERHANG,
  };
}

export function isNotebook(dimensions: BookDimensions): dimensions is NotebookDimensions {
  return (dimensions as Partial<NotebookDimensions>).binding === 'coil';
}

/** Leaves and both covers, cm. */
export function notebookThickness(d: BookDimensions): number {
  return d.leafCount * d.leafThickness + 2 * d.boardThickness;
}

const coils = new WeakMap<BookDimensions, Coil>();

/** The coil that a notebook of these dimensions needs: the thicker it is, the larger. */
export function coilOf(d: BookDimensions): Coil {
  let coil = coils.get(d);
  if (!coil) {
    const holes = Math.max(2, Math.floor((d.pageHeight - 1.2) / PITCH) + 1);
    coil = {
      radius: Math.max(SMALLEST, ROOMY * notebookThickness(d)),
      wire: WIRE,
      inset: INSET,
      hole: HOLE,
      pitch: PITCH,
      holes,
    };
    coils.set(d, coil);
  }
  return coil;
}

/** Middle of hole `index`, from the middle of the page towards the foot, cm. */
export function holeAt(coil: Coil, index: number): number {
  return (index - (coil.holes - 1) / 2) * coil.pitch;
}

/**
 * A closed notebook lying on its back, in book-local axes: origin at the middle of its underside, +x to the
 * fore-edge. Enough to draw a stand-in for one.
 */
export interface NotebookBox {
  /** All of it, coil included. The coil is thicker than a thin notebook, whose leaves it lifts. */
  width: number;
  height: number;
  thickness: number;
  /** Covers and leaves. */
  cover: { width: number; height: number; thickness: number };
  /** Axis of the coil. */
  axis: { x: number; y: number };
  /** Bound edge of the covers. */
  boundX: number;
}

export function notebookBox(d: BookDimensions): NotebookBox {
  const { radius, wire, inset } = coilOf(d);
  const cover = {
    width: d.pageWidth + d.boardSquare,
    height: d.pageHeight + 2 * d.boardSquare,
    thickness: notebookThickness(d),
  };
  const outer = radius + wire;
  const width = outer + radius - inset + cover.width;
  const axisX = outer - width / 2;
  return {
    width,
    height: cover.height,
    thickness: Math.max(2 * outer, cover.thickness),
    cover,
    axis: { x: axisX, y: outer },
    boundX: axisX + radius - inset,
  };
}
