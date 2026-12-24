import { BufferAttribute, BufferGeometry } from 'three';

/**
 * One closed book that takes on any size in the vertex shader. Every vertex is a point on the unit book
 * plus an offset in centimetres, so that boards, joints and squares keep their thickness while the book
 * around them grows:
 *
 *   point = slice * (thickness / 2, height, width / 2) + position + arc * bulge * z
 *
 * The axes are those of `Pose`. `bulge` is how far the rounded spine stands out, and depends on the
 * thickness.
 */

/** What a point is made of; see the fragment shader in `book-material.ts`. */
export const SURFACE = { spine: 0, front: 1, case: 2, leaves: 3, headband: 4 } as const;

const BOARD = 0.26;
/** Overhang of the boards beyond the leaves. */
const SQUARE = 0.32;
const JOINT = 0.62;
const GROOVE = 0.09;
const BEVEL = 0.05;

interface Point {
  /** x in half-thicknesses, z in half-widths, then offsets in cm, then share of the bulge. */
  sx: number;
  sz: number;
  x: number;
  z: number;
  arc: number;
  nx: number;
  nz: number;
}

class Builder {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly slice: number[] = [];
  readonly surface: number[] = [];
  readonly index: number[] = [];

  vertex(
    p: Point,
    sy: number,
    y: number,
    ny: number,
    surface: number,
    u: number,
    v: number,
  ): number {
    const at = this.position.length / 3;
    const flat = Math.sqrt(1 - ny * ny);
    this.position.push(p.x, y, p.z);
    this.normal.push(p.nx * flat, ny, p.nz * flat);
    this.slice.push(p.sx, sy, p.sz, p.arc);
    this.surface.push(surface, u, v);
    return at;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, a, c, d);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    const set = (name: string, data: number[], size: number) =>
      geometry.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
    set('position', this.position, 3);
    set('normal', this.normal, 3);
    set('slice', this.slice, 4);
    set('surface', this.surface, 3);
    geometry.setIndex(this.wound());
    return geometry;
  }

  /** The triangles, each turned to face the way its normals point on a book of ordinary size. */
  private wound(): number[] {
    const [halfThickness, height, halfWidth, bulge] = [1.5, 22, 7.5, 0.5];
    const { position, slice, normal, index } = this;
    const at = (i: number) => [
      slice[i * 4]! * halfThickness + position[i * 3]!,
      slice[i * 4 + 1]! * height + position[i * 3 + 1]!,
      slice[i * 4 + 2]! * halfWidth + position[i * 3 + 2]! + slice[i * 4 + 3]! * bulge,
    ];
    const result: number[] = [];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i]!, index[i + 1]!, index[i + 2]!];
      const [p, q, r] = [at(a), at(b), at(c)];
      const u = q.map((value, k) => value - p[k]!);
      const v = r.map((value, k) => value - p[k]!);
      const face = [
        u[1]! * v[2]! - u[2]! * v[1]!,
        u[2]! * v[0]! - u[0]! * v[2]!,
        u[0]! * v[1]! - u[1]! * v[0]!,
      ];
      let agreement = 0;
      for (const vertex of [a, b, c]) {
        for (let k = 0; k < 3; k++) agreement += face[k]! * normal[vertex * 3 + k]!;
      }
      if (agreement < 0) result.push(a, c, b);
      else result.push(a, b, c);
    }
    return result;
  }
}

/** @param detail `near` has bevels, joints and headbands; `far` keeps only the shape. */
export function bookGeometry(detail: 'near' | 'far'): BufferGeometry {
  const near = detail === 'near';
  const b = new Builder();
  const steps = near ? 12 : 4;

  // The outside of the case, from the fore-edge of the front board round the spine to the back's.
  // `side` is +1 on the front.
  const board = (side: 1 | -1, inset: number): Point[] => {
    const x = -side * inset;
    const nx = inset ? -side : side;
    const points: Point[] = [
      { sx: side, sz: -1, x, z: 0, arc: 0, nx, nz: 0 },
      { sx: side, sz: 1, x, z: -JOINT, arc: -1, nx, nz: 0 },
    ];
    if (near && !inset) {
      const dip = x - side * GROOVE;
      points.push({ sx: side, sz: 1, x: dip, z: -JOINT * 0.55, arc: -1, nx: side * 0.95, nz: 0.3 });
    }
    return points;
  };
  const back = (inset: number): Point[] =>
    Array.from({ length: steps + 1 }, (_, i) => {
      const u = 1 - (2 * i) / steps;
      // The shader derives the normals of the rounded back from u, which it finds in the slice.
      return {
        sx: u,
        sz: 1,
        x: -u * inset,
        z: -inset * 0.7,
        arc: -u * u,
        nx: 0,
        nz: inset ? -1 : 1,
      };
    });
  const outline = (inset: number) => ({
    front: board(1, inset),
    spine: back(inset),
    rear: board(-1, inset).reverse(),
  });
  const outer = outline(0);
  const inner = outline(BOARD);

  const levels = near
    ? [
        { sy: 0, y: 0, inset: BEVEL, ny: -0.7 },
        { sy: 0, y: BEVEL, inset: 0, ny: 0 },
        { sy: 1, y: -BEVEL, inset: 0, ny: 0 },
        { sy: 1, y: 0, inset: BEVEL, ny: 0.7 },
      ]
    : [
        { sy: 0, y: 0, inset: 0, ny: 0 },
        { sy: 1, y: 0, inset: 0, ny: 0 },
      ];

  const wall = (points: Point[], surface: number, u: (i: number) => number) => {
    for (let i = 0; i + 1 < points.length; i++) {
      for (let k = 0; k + 1 < levels.length; k++) {
        const corner = (point: Point, level: (typeof levels)[number], at: number) =>
          b.vertex(
            { ...point, x: point.x - point.nx * level.inset, z: point.z - point.nz * level.inset },
            level.sy,
            level.y,
            level.ny,
            surface,
            at,
            level.sy,
          );
        const [p, q] = [points[i]!, points[i + 1]!];
        const [low, high] = [levels[k]!, levels[k + 1]!];
        b.quad(
          corner(p, low, u(i)),
          corner(p, high, u(i)),
          corner(q, high, u(i + 1)),
          corner(q, low, u(i + 1)),
        );
      }
    }
  };
  // On the front cover u runs from the spine to the fore-edge, and the joint shows cloth.
  wall(outer.front.slice(0, 2), SURFACE.front, (i) => (i ? 0.05 : 1));
  if (near) wall(outer.front.slice(1), SURFACE.case, () => 0);
  // Seen from outside, the back runs from the front cover on the right to the back one on the left.
  const joined = [outer.front.at(-1)!, ...outer.spine, outer.rear[0]!];
  wall(joined.slice(0, 2), SURFACE.case, () => 0);
  wall(outer.spine, SURFACE.spine, (i) => 1 - i / steps);
  wall(joined.slice(-2), SURFACE.case, () => 0);
  wall(outer.rear, SURFACE.case, () => 0);

  // The thickness of the case at head and foot, and the lip inside it.
  const outside = [
    outer.front[0]!,
    outer.front[1]!,
    ...outer.spine,
    outer.rear.at(-2)!,
    outer.rear.at(-1)!,
  ];
  const inside = [...inner.front, ...inner.spine, ...inner.rear];
  for (const top of near ? [true, false] : [true]) {
    const ny = top ? 1 : -1;
    const sy = top ? 1 : 0;
    for (let i = 0; i + 1 < outside.length; i++) {
      const rim = (point: Point, inset: number) =>
        b.vertex(
          { ...point, x: point.x - point.nx * inset, z: point.z - point.nz * inset },
          sy,
          0,
          ny,
          SURFACE.case,
          0,
          sy,
        );
      const bevel = near ? BEVEL : 0;
      const ring = [
        rim(outside[i]!, bevel),
        rim(outside[i + 1]!, bevel),
        rim(inside[i + 1]!, 0),
        rim(inside[i]!, 0),
      ];
      if (top) b.quad(ring[0]!, ring[3]!, ring[2]!, ring[1]!);
      else b.quad(ring[0]!, ring[1]!, ring[2]!, ring[3]!);
      if (!near) continue;
      const depth = top ? -SQUARE * 1.6 : SQUARE * 1.6;
      const lip = (point: Point, y: number) => b.vertex(point, sy, y, 0, SURFACE.case, 0, sy);
      const [p, q] = [inside[i]!, inside[i + 1]!];
      const strip = [lip(p, 0), lip(q, 0), lip(q, depth), lip(p, depth)];
      if (top) b.quad(strip[0]!, strip[3]!, strip[2]!, strip[1]!);
      else b.quad(strip[0]!, strip[1]!, strip[2]!, strip[3]!);
    }
  }
  if (near) {
    // Fore-edges of the boards.
    for (const side of [1, -1] as const) {
      const at = (inset: number, sy: number) =>
        b.vertex(
          { sx: side, sz: -1, x: -side * inset, z: 0, arc: 0, nx: 0, nz: -1 },
          sy,
          0,
          0,
          SURFACE.case,
          0,
          sy,
        );
      const q = [at(0, 0), at(BOARD, 0), at(BOARD, 1), at(0, 1)] as const;
      if (side === 1) b.quad(...q);
      else b.quad(q[0], q[3], q[2], q[1]);
    }
  }

  // The leaves: rounded like the spine on the inside, hollowed to match at the fore-edge.
  const divisions = near ? 6 : 2;
  const edge = (u: number, spine: boolean): Point => ({
    sx: u,
    sz: spine ? 1 : -1,
    x: -u * BOARD,
    z: spine ? -0.16 : SQUARE,
    arc: spine ? -u * u : 0.8 * (1 - u * u),
    nx: 0,
    nz: spine ? 1 : -1,
  });
  for (let i = 0; i < divisions; i++) {
    const u = 1 - (2 * i) / divisions;
    const w = 1 - (2 * (i + 1)) / divisions;
    for (const top of near ? [true, false] : [true]) {
      const y = top ? -SQUARE : SQUARE;
      const at = (value: number, spine: boolean) =>
        b.vertex(
          edge(value, spine),
          top ? 1 : 0,
          y,
          top ? 1 : -1,
          SURFACE.leaves,
          value,
          spine ? 1 : 0,
        );
      const ring = [at(u, true), at(u, false), at(w, false), at(w, true)] as const;
      if (top) b.quad(...ring);
      else b.quad(ring[3], ring[2], ring[1], ring[0]);
    }
    const fore = (value: number, sy: number) =>
      b.vertex(edge(value, false), sy, sy ? -SQUARE : SQUARE, 0, SURFACE.leaves, value, sy);
    b.quad(fore(u, 0), fore(w, 0), fore(w, 1), fore(u, 1));
    if (!near) continue;
    const band = (value: number, out: number, y: number) =>
      b.vertex(
        { ...edge(value, true), z: -0.24 - out, nz: -0.3 },
        1,
        -SQUARE + y,
        0.95,
        SURFACE.headband,
        value,
        0,
      );
    b.quad(band(u, 0, 0.14), band(u, 0.2, 0.02), band(w, 0.2, 0.02), band(w, 0, 0.14));
  }
  return b.build();
}
