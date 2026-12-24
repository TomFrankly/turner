/**
 * A finer render mesh over a simulated sheet: a bicubic Catmull-Rom surface through the grid points,
 * with analytic normals. It interpolates, so it touches the same support the simulation does.
 *
 * Buffers are shared by reference and rewritten in place by `update`; `uvs` and `indices` are constant.
 */
export class SheetSurface {
  readonly columns: number;
  readonly rows: number;
  /** xyz triples, row-major, in the layout of `PaperSheet.positions`. */
  readonly positions: Float32Array;
  /** Unit normals on the recto side. */
  readonly normals: Float32Array;
  /** u from the spine (0) to the fore-edge (1), v from the head (0) to the foot (1). */
  readonly uvs: Float32Array;
  /** Triangles wound counter-clockwise as seen from the recto. */
  readonly indices: Uint32Array;

  private readonly coarseColumns: number;
  private readonly coarseRows: number;
  private readonly subdivisions: number;
  /** Per phase of a cell: four Catmull-Rom weights followed by their four derivatives. */
  private readonly weights: Float64Array;
  /** Coarse rows refined along u: position and u-tangent, padded by one row at each end. */
  private readonly rowPositions: Float64Array;
  private readonly rowTangents: Float64Array;

  constructor(columns: number, rows: number, subdivisions = 3) {
    this.coarseColumns = columns;
    this.coarseRows = rows;
    this.subdivisions = subdivisions;
    this.columns = (columns - 1) * subdivisions + 1;
    this.rows = (rows - 1) * subdivisions + 1;
    const count = this.columns * this.rows;
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    this.uvs = new Float32Array(count * 2);
    this.indices = new Uint32Array((this.columns - 1) * (this.rows - 1) * 6);
    this.rowPositions = new Float64Array(this.columns * (rows + 2) * 3);
    this.rowTangents = new Float64Array(this.columns * (rows + 2) * 3);

    this.weights = new Float64Array(subdivisions * 8);
    for (let s = 0; s < subdivisions; s++) {
      const t = s / subdivisions;
      const t2 = t * t;
      const t3 = t2 * t;
      this.weights.set(
        [
          (-t3 + 2 * t2 - t) / 2,
          (3 * t3 - 5 * t2 + 2) / 2,
          (-3 * t3 + 4 * t2 + t) / 2,
          (t3 - t2) / 2,
          (-3 * t2 + 4 * t - 1) / 2,
          (9 * t2 - 10 * t) / 2,
          (-9 * t2 + 8 * t + 1) / 2,
          (3 * t2 - 2 * t) / 2,
        ],
        s * 8,
      );
    }

    let q = 0;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.columns; c++) {
        const i = r * this.columns + c;
        this.uvs[i * 2] = c / (this.columns - 1);
        this.uvs[i * 2 + 1] = r / (this.rows - 1);
        if (r === this.rows - 1 || c === this.columns - 1) continue;
        const below = i + this.columns;
        this.indices[q++] = i;
        this.indices[q++] = below;
        this.indices[q++] = i + 1;
        this.indices[q++] = i + 1;
        this.indices[q++] = below;
        this.indices[q++] = below + 1;
      }
    }
  }

  /** Refits the surface to `source`, the `positions` of a sheet with the grid given at construction. */
  update(source: Float32Array): void {
    this.refineRows(source);
    const { columns, rows, subdivisions, coarseRows, weights, positions, normals } = this;
    const rowPositions = this.rowPositions;
    const rowTangents = this.rowTangents;
    const stride = columns * 3;
    for (let r = 0; r < rows; r++) {
      const cell = Math.min(Math.floor(r / subdivisions), coarseRows - 1);
      const w = (r - cell * subdivisions) * 8;
      const w0 = weights[w]!;
      const w1 = weights[w + 1]!;
      const w2 = weights[w + 2]!;
      const w3 = weights[w + 3]!;
      const d0 = weights[w + 4]!;
      const d1 = weights[w + 5]!;
      const d2 = weights[w + 6]!;
      const d3 = weights[w + 7]!;
      // On the last row the fourth point has no weight; reading the third in its place stays in bounds.
      const a = cell * stride;
      const b = a + stride;
      const c = b + stride;
      const d = cell === coarseRows - 1 ? c : c + stride;
      const o = r * stride;
      for (let k = 0; k < stride; k += 3) {
        const p = rowPositions;
        const t = rowTangents;
        positions[o + k] = w0 * p[a + k]! + w1 * p[b + k]! + w2 * p[c + k]! + w3 * p[d + k]!;
        positions[o + k + 1] =
          w0 * p[a + k + 1]! + w1 * p[b + k + 1]! + w2 * p[c + k + 1]! + w3 * p[d + k + 1]!;
        positions[o + k + 2] =
          w0 * p[a + k + 2]! + w1 * p[b + k + 2]! + w2 * p[c + k + 2]! + w3 * p[d + k + 2]!;
        const vx = d0 * p[a + k]! + d1 * p[b + k]! + d2 * p[c + k]! + d3 * p[d + k]!;
        const vy =
          d0 * p[a + k + 1]! + d1 * p[b + k + 1]! + d2 * p[c + k + 1]! + d3 * p[d + k + 1]!;
        const vz =
          d0 * p[a + k + 2]! + d1 * p[b + k + 2]! + d2 * p[c + k + 2]! + d3 * p[d + k + 2]!;
        const ux = w0 * t[a + k]! + w1 * t[b + k]! + w2 * t[c + k]! + w3 * t[d + k]!;
        const uy =
          w0 * t[a + k + 1]! + w1 * t[b + k + 1]! + w2 * t[c + k + 1]! + w3 * t[d + k + 1]!;
        const uz =
          w0 * t[a + k + 2]! + w1 * t[b + k + 2]! + w2 * t[c + k + 2]! + w3 * t[d + k + 2]!;
        const nx = vy * uz - vz * uy;
        const ny = vz * ux - vx * uz;
        const nz = vx * uy - vy * ux;
        const inverse = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
        normals[o + k] = nx * inverse;
        normals[o + k + 1] = ny * inverse;
        normals[o + k + 2] = nz * inverse;
      }
    }
  }

  private refineRows(source: Float32Array): void {
    const { columns, coarseColumns, coarseRows, subdivisions, weights } = this;
    const outP = this.rowPositions;
    const outT = this.rowTangents;
    const stride = columns * 3;
    for (let r = 0; r < coarseRows; r++) {
      const base = r * coarseColumns * 3;
      const out = (r + 1) * stride;
      for (let c = 0; c < columns; c++) {
        const cell = Math.min(Math.floor(c / subdivisions), coarseColumns - 2);
        const phase = c - cell * subdivisions;
        const last = phase === subdivisions;
        const w = last ? 0 : phase * 8;
        const i1 = base + (last ? cell + 1 : cell) * 3;
        const hasBefore = i1 > base;
        const hasAfter1 = i1 + 3 < base + coarseColumns * 3;
        const hasAfter2 = i1 + 6 < base + coarseColumns * 3;
        for (let axis = 0; axis < 3; axis++) {
          // Missing neighbours are extrapolated linearly, so the free edges stay straight-ended.
          const p1 = source[i1 + axis]!;
          const before = hasBefore ? source[i1 - 3 + axis]! : 0;
          const p2 = hasAfter1 ? source[i1 + 3 + axis]! : 2 * p1 - before;
          const p0 = hasBefore ? before : 2 * p1 - p2;
          const p3 = hasAfter2 ? source[i1 + 6 + axis]! : 2 * p2 - p1;
          const o = out + c * 3 + axis;
          outP[o] =
            weights[w]! * p0 + weights[w + 1]! * p1 + weights[w + 2]! * p2 + weights[w + 3]! * p3;
          outT[o] =
            weights[w + 4]! * p0 +
            weights[w + 5]! * p1 +
            weights[w + 6]! * p2 +
            weights[w + 7]! * p3;
        }
      }
    }
    const last = (coarseRows + 1) * stride;
    for (let k = 0; k < stride; k++) {
      outP[k] = 2 * outP[stride + k]! - outP[2 * stride + k]!;
      outT[k] = 2 * outT[stride + k]! - outT[2 * stride + k]!;
      outP[last + k] = 2 * outP[last - stride + k]! - outP[last - 2 * stride + k]!;
      outT[last + k] = 2 * outT[last - stride + k]! - outT[last - 2 * stride + k]!;
    }
  }
}
