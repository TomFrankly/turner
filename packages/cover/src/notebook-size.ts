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
export const OVERHANG = 0.1;
export const COVER_CORNER = 0.3;

/** Half the thickness of the filament, which is 2.2 mm in thin notebooks and 2.6 mm in the thickest. */
const WIRE = { least: 0.11, perThickness: 0.0115, most: 0.13 };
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
      wire: Math.min(WIRE.most, WIRE.least + WIRE.perThickness * notebookThickness(d)),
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

// Leaves and covers are parallel planes, each at a fixed offset from the axis of the coil.

/** Between covers and leaves, cm. */
const GAP = 0.01;
/** Between the coil, or the edge of a cover, and the desk, cm. */
const CLEARANCE = 0.01;
/** Kept between the wire and the rim of a hole, cm. */
const PLAY = 0.01;

/** Offset of the outer faces of the covers from the axis. */
export const coverOffset = (d: BookDimensions): number => notebookThickness(d) / 2 + GAP;

/**
 * Offset of a leaf from the axis, `depth` cm of leaves away from a cover, on the side facing away from that
 * cover where it is positive.
 */
export const leafOffset = (d: BookDimensions, depth: number): number =>
  d.boardThickness + GAP + depth - coverOffset(d);

/** How far the wire can be from the middle of a hole in a plane at this offset, which it crosses at a slant. */
export function holeSlack(d: BookDimensions, offset: number): number {
  const { radius, wire, hole } = coilOf(d);
  const crossing = Math.sqrt(radius * radius - offset * offset);
  return Math.max(0, hole.width / 2 - (wire * radius) / crossing - PLAY);
}

/**
 * Distance of the bound edge from the axis, along a plane at this offset. The wire is round, so that the
 * planes in the middle would stand out from the others; the play in the holes is used to keep edges flush.
 */
export function boundEdge(d: BookDimensions, offset: number): number {
  const { radius, inset } = coilOf(d);
  const outermost = coverOffset(d);
  const least = Math.sqrt(radius * radius - outermost * outermost);
  const flush = (least + holeSlack(d, outermost) + radius - holeSlack(d, 0)) / 2;
  const at = Math.sqrt(radius * radius - offset * offset);
  const slack = holeSlack(d, offset);
  return Math.min(at + slack, Math.max(at - slack, flush)) - inset;
}

/** Slope of a cover that lies on the desk, whose bound edge the coil holds up, rad. */
function slopeOf(d: BookDimensions): number {
  const { radius, wire } = coilOf(d);
  const offset = coverOffset(d);
  const reach = boundEdge(d, offset) + d.pageWidth + d.boardSquare;
  return Math.asin((radius + wire) / Math.hypot(reach, offset)) - Math.atan(offset / reach);
}

/**
 * A closed notebook lying on a desk, front up, in book-local axes: +x to the fore-edge, +y up, +z to the foot. The
 * origin is on the desk under the middle of its width, as that of a `BookObject` is: a stand-in placed at the
 * same position and turned alike coincides with it. Covers and leaves form one box, whose bound edge the
 * coil holds up, so that it slopes to the desk at the fore-edge.
 */
export interface NotebookBox {
  /** All of it, coil included. The coil is thicker than a thin notebook. */
  width: number;
  height: number;
  thickness: number;
  /** Axis of the coil. */
  axis: { x: number; y: number };
  /** Covers and leaves, centred on the height of the axis, before they are turned about it by `-slope`. */
  cover: { width: number; height: number; thickness: number };
  /** Bound edge of the covers, before that turn. */
  boundX: number;
  /** About z, rad. */
  slope: number;
}

const boxes = new WeakMap<BookDimensions, NotebookBox>();

export function notebookBox(d: BookDimensions): NotebookBox {
  const known = boxes.get(d);
  if (known) return known;
  const { radius, wire } = coilOf(d);
  const boundX = boundEdge(d, coverOffset(d));
  const reach = boundX + d.pageWidth + d.boardSquare;
  const outer = radius + wire;
  const box: NotebookBox = {
    width: outer + reach,
    height: d.pageHeight + 2 * d.boardSquare,
    thickness: 2 * outer + CLEARANCE,
    axis: { x: (outer - reach) / 2, y: outer + CLEARANCE },
    boundX: boundX + (outer - reach) / 2,
    cover: {
      width: d.pageWidth + d.boardSquare,
      height: d.pageHeight + 2 * d.boardSquare,
      thickness: 2 * coverOffset(d),
    },
    slope: slopeOf(d),
  };
  boxes.set(d, box);
  return box;
}
