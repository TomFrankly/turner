import type { PaperMaterial, SupportSurface } from './types.ts';

/**
 * Extended position-based dynamics of one sheet on a regular grid.
 *
 * Integration follows Macklin et al., "XPBD: Position-Based Simulation of Compliant Constrained
 * Dynamics" (2016), with one iteration per small substep as in "Small Steps in Physics Simulation"
 * (2019). Bending is the thin-plate energy for a flat rest shape under isometry, which is quadratic
 * in the positions (Bergou et al., "A Quadratic Bending Model for Inextensible Surfaces", 2006);
 * on a grid it splits into independent linear constraints x₀ − 2x₁ + x₂ and x₀₀ − x₁₀ − x₀₁ + x₁₁.
 *
 * Centimetres, grams, seconds. Column 0 is the bound edge and never moves by itself.
 */

/** Simulation advances in ticks of this length whatever the frame rate. */
export const TICK = 1 / 120;
export const SUBSTEPS = 8;
const H = TICK / SUBSTEPS;
const GRAVITY = 981;

/** Hand force limit in dyn; 10³ is about one gram-force and a page weighs three. Beyond it the page slips behind the hand. */
const HAND_FORCE = 8e3;
/** Compliance of the fingertips, cm/dyn. */
const HAND_COMPLIANCE = 1e-5;
const HAND_RADIUS = 2.2;
/**
 * Next to the spine a bound leaf is limp from use: bending stiffness starts at this fraction and
 * reaches that of flat paper at GUTTER_REACH cm.
 */
const GUTTER_LIMPNESS = 0.12;
const GUTTER_REACH = 2.5;
/** Tolerance around the edges of the page stacks, cm; see `ground`. */
const INSET = 0.02;
const OVERHANG = 0.3;
/** Fore-edges reach differently far, depending on the bend each leaf makes at the gutter. */
const FANNING = 0.7;
const MAX_HAND_POINTS = 128;

/**
 * In-plane compliances, cm/dyn. Real paper is some thousand times stiffer still; these keep strain
 * well below what the eye can see while letting a cell's edges and diagonals be chords of a curve,
 * which are shorter than the paper along them by dx²/24R², up to 0.2 % in the tightest curls.
 */
const EDGE_COMPLIANCE = 1.5e-6;
const SHEAR_COMPLIANCE = 3e-6;

/** LDLᵀ factors of M/h² + K for a line of points under three-point bending; unit lower bands l1, l2. */
interface BendingLine {
  size: number;
  /** Interior mass over h², g/s². The ends of the line that are free carry half of it. */
  inertia: number;
  /** Energy ½·stiffness·|x₀ − 2x₁ + x₂ − rest|² of each triple. */
  stiffness: Float64Array;
  l1: Float64Array;
  l2: Float64Array;
  /** Reciprocals of the diagonal D. */
  pivot: Float64Array;
}

/**
 * @param size number of moving points
 * @param clamp when given, a fixed point precedes the line, joined to it by a hinge of this stiffness
 */
function factorBendingLine(
  size: number,
  inertia: number,
  stiffness: Float64Array,
  clamp?: number,
): BendingLine {
  const d0 = new Float64Array(size).fill(inertia);
  const d1 = new Float64Array(size);
  const d2 = new Float64Array(size);
  d0[size - 1]! /= 2;
  if (clamp === undefined) d0[0]! /= 2;
  else d0[0]! += clamp;
  const coefficients = [1, -2, 1];
  const start = clamp === undefined ? 0 : -1;
  for (let first = start; first + 2 < size; first++) {
    const k = stiffness[first - start]!;
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b <= a; b++) {
        const row = first + a;
        if (first + b < 0) continue;
        const band = a === b ? d0 : a - b === 1 ? d1 : d2;
        band[row]! += k * coefficients[a]! * coefficients[b]!;
      }
    }
  }
  const l1 = new Float64Array(size);
  const l2 = new Float64Array(size);
  const pivot = new Float64Array(size);
  for (let k = 0; k < size; k++) {
    const p1 = k > 0 ? 1 / pivot[k - 1]! : 0;
    const p2 = k > 1 ? 1 / pivot[k - 2]! : 0;
    if (k > 1) l2[k] = d2[k]! / p2;
    if (k > 0) l1[k] = (d1[k]! - (k > 1 ? l2[k]! * p2 * l1[k - 1]! : 0)) / p1;
    pivot[k] = 1 / (d0[k]! - l1[k]! * l1[k]! * p1 - l2[k]! * l2[k]! * p2);
  }
  return { size, inertia, stiffness, l1, l2, pivot };
}

export class SheetSolver {
  readonly count: number;
  readonly dx: number;
  readonly dz: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly vz: Float64Array;
  /** Unit normals on the recto side, refreshed every tick. */
  readonly nx: Float64Array;
  readonly ny: Float64Array;
  readonly nz: Float64Array;
  /** Inverse masses, 1/g; zero along the bound edge. */
  readonly w: Float64Array;
  /** Positions at the start of the substep. */
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly pz: Float64Array;

  support: SupportSurface;
  spineX: number;
  spineY: number;

  /** Hand: held points, their weights (summing to 1), and where the fingertips are. */
  handCount = 0;
  handX = 0;
  handY = 0;
  handZ = 0;
  private readonly handIndex = new Int32Array(MAX_HAND_POINTS);
  private readonly handWeight = new Float64Array(MAX_HAND_POINTS);

  private readonly across: BendingLine;
  private readonly along: BendingLine;
  private readonly hinge: number;
  /**
   * How the leaf lies on the right and on the left: first strip, then second differences, per column.
   */
  private readonly restX: Float64Array[];
  private readonly restY: Float64Array[];
  /** Force that this rest shape puts on each column of a row. */
  private readonly loadX: Float64Array;
  private readonly loadY: Float64Array;
  private readonly drapeX: Float64Array;
  private readonly drapeY: Float64Array;

  /** Scratch for the direct solves along one grid line. */
  private readonly lineX: Float64Array;
  private readonly lineY: Float64Array;
  private readonly lineZ: Float64Array;
  private readonly lineBX: Float64Array;
  private readonly lineBY: Float64Array;
  private readonly lineBZ: Float64Array;
  private readonly lineUpper: Float64Array;
  private readonly lineLambda: Float64Array;

  private readonly slopeX: Float64Array;
  private readonly slopeZ: Float64Array;
  private readonly near: Uint8Array;
  /**
   * Strips between neighbouring rows, taken in pairs from the head and the foot inwards. A mirrored
   * order treats both ends alike; an unchanging one lets a held sheet come to a true standstill.
   */
  private readonly stripOrder: Int32Array;

  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  private readonly material: PaperMaterial;
  private readonly deskHeight: number;
  readonly contactOffset: number;

  constructor(
    columns: number,
    rows: number,
    width: number,
    height: number,
    material: PaperMaterial,
    support: SupportSurface,
    spine: { x: number; y: number },
    deskHeight: number,
    contactOffset: number,
  ) {
    this.columns = columns;
    this.rows = rows;
    this.width = width;
    this.height = height;
    this.material = material;
    this.support = support;
    this.spineX = spine.x;
    this.spineY = spine.y;
    this.deskHeight = deskHeight;
    this.contactOffset = contactOffset;
    const n = (this.count = columns * rows);
    this.dx = width / (columns - 1);
    this.dz = height / (rows - 1);
    const array = () => new Float64Array(n);
    this.x = array();
    this.y = array();
    this.z = array();
    this.vx = array();
    this.vy = array();
    this.vz = array();
    this.nx = array();
    this.ny = array();
    this.nz = array();
    this.w = array();
    this.px = array();
    this.py = array();
    this.pz = array();
    this.slopeX = array();
    this.slopeZ = array();
    this.near = new Uint8Array(n);
    this.stripOrder = Int32Array.from({ length: rows - 1 }, (_, q) =>
      q % 2 === 0 ? q / 2 : rows - 2 - (q - 1) / 2,
    );
    const longest = Math.max(columns, rows);
    const scratch = () => new Float64Array(longest);
    this.lineX = scratch();
    this.lineY = scratch();
    this.lineZ = scratch();
    this.lineBX = scratch();
    this.lineBY = scratch();
    this.lineBZ = scratch();
    this.lineUpper = scratch();
    this.lineLambda = scratch();

    this.restX = [scratch(), scratch()];
    this.restY = [scratch(), scratch()];
    this.loadX = scratch();
    this.loadY = scratch();
    this.drapeX = scratch();
    this.drapeY = scratch();

    const { dx, dz } = this;
    const mass = material.density * dx * dz;
    this.hinge = (material.gutter * dz) / (dx * dx);
    const stiffAcross = new Float64Array(columns - 2);
    for (let c = 1; c < columns - 1; c++) {
      const t = Math.min((c * dx) / GUTTER_REACH, 1);
      const limp = GUTTER_LIMPNESS + (1 - GUTTER_LIMPNESS) * t * t * (3 - 2 * t);
      stiffAcross[c - 1] = (limp * material.bendAcross * dz) / dx ** 3;
    }
    const stiffAlong = new Float64Array(rows - 2).fill((material.bendAlong * dx) / dz ** 3);
    this.across = factorBendingLine(columns - 1, mass / (H * H), stiffAcross, this.hinge);
    this.along = factorBendingLine(rows, mass / (H * H), stiffAlong);
    for (let r = 0; r < rows; r++) {
      for (let c = 1; c < columns; c++) {
        const share = (c === columns - 1 ? 0.5 : 1) * (r === 0 || r === rows - 1 ? 0.5 : 1);
        this.w[r * columns + c] = 1 / (mass * share);
      }
    }
  }

  /**
   * Height of the solid below (x, z), without the contact offset.
   *
   * The edges of a leaf at rest coincide with the edges of the stack beneath it, where the height is
   * a cliff. A little way outside, they count as lying on it.
   */
  ground(x: number, z: number): number {
    const halfHeight = this.height / 2;
    if (z > halfHeight - INSET && z < halfHeight + OVERHANG) z = halfHeight - INSET;
    else if (z < INSET - halfHeight && z > -OVERHANG - halfHeight) z = INSET - halfHeight;
    let h = this.support.heightAt(x, z);
    if (!(h > this.deskHeight)) {
      h = this.support.heightAt(x > this.spineX ? x - FANNING : x + FANNING, z);
    }
    return h > this.deskHeight ? h : this.deskHeight;
  }

  /**
   * Shape taken by a line of paper from the spine lying on the support on one side: `outX`, `outY`
   * receive a point per column. Each strip goes in the lowest direction that keeps it off the ground.
   */
  drape(direction: 1 | -1, z: number, outX: Float64Array, outY: Float64Array): void {
    const { columns, dx, contactOffset } = this;
    let x = this.spineX;
    let y = this.spineY;
    for (let c = 0; c < columns; c++) {
      outX[c] = x;
      outY[c] = y;
      let low = -1;
      let high = Math.PI / 2;
      for (let k = 0; k < 12; k++) {
        const middle = (low + high) / 2;
        const nextX = x + direction * Math.cos(middle) * dx;
        if (y + Math.sin(middle) * dx > this.ground(nextX, z) + contactOffset) high = middle;
        else low = middle;
      }
      x += direction * Math.cos(high) * dx;
      y += Math.sin(high) * dx;
    }
  }

  /** Looks up again how the leaf would lie on either side; see `setTurned`. */
  learnSupport(): void {
    const { columns, drapeX, drapeY } = this;
    for (let side = 0; side < 2; side++) {
      this.drape(side === 0 ? 1 : -1, 0, drapeX, drapeY);
      const outX = this.restX[side]!;
      const outY = this.restY[side]!;
      outX[0] = drapeX[1]! - drapeX[0]!;
      outY[0] = drapeY[1]! - drapeY[0]!;
      for (let c = 1; c < columns - 1; c++) {
        outX[c] = drapeX[c - 1]! - 2 * drapeX[c]! + drapeX[c + 1]!;
        outY[c] = drapeY[c - 1]! - 2 * drapeY[c]! + drapeY[c + 1]!;
      }
    }
  }

  /**
   * A bound leaf has long taken the shape of the stacks it lies on, above all in the gutter, so its
   * bending is measured from that shape: on the right as it lies there, on the left as it lies
   * there, and in between a blend by `turned` (0 right, 1 left), which is nearly straight midway.
   */
  setTurned(turned: number): void {
    const t = Math.min(Math.max((turned - 0.06) / 0.88, 0), 1);
    const left = t * t * (3 - 2 * t);
    const { loadX, loadY, across, restX, restY } = this;
    loadX.fill(0);
    loadY.fill(0);
    const blend = (rest: Float64Array[], c: number) =>
      rest[0]![c]! * (1 - left) + rest[1]![c]! * left;
    loadX[1] = this.hinge * blend(restX, 0);
    loadY[1] = this.hinge * blend(restY, 0);
    for (let c = 1; c < this.columns - 1; c++) {
      const bx = across.stiffness[c - 1]! * blend(restX, c);
      const by = across.stiffness[c - 1]! * blend(restY, c);
      if (c > 1) {
        loadX[c - 1] = loadX[c - 1]! + bx;
        loadY[c - 1] = loadY[c - 1]! + by;
      }
      loadX[c] = loadX[c]! - 2 * bx;
      loadY[c] = loadY[c]! - 2 * by;
      loadX[c + 1] = loadX[c + 1]! + bx;
      loadY[c + 1] = loadY[c + 1]! + by;
    }
  }

  hold(u: number, v: number): void {
    const { columns, rows, dx, dz, handIndex, handWeight } = this;
    const centreX = u * this.width;
    const centreZ = v * this.height;
    let count = 0;
    let total = 0;
    const c0 = Math.max(1, Math.floor((centreX - HAND_RADIUS) / dx));
    const c1 = Math.min(columns - 1, Math.ceil((centreX + HAND_RADIUS) / dx));
    const r0 = Math.max(0, Math.floor((centreZ - HAND_RADIUS) / dz));
    const r1 = Math.min(rows - 1, Math.ceil((centreZ + HAND_RADIUS) / dz));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const a = c * dx - centreX;
        const b = r * dz - centreZ;
        const falloff = 1 - (a * a + b * b) / (HAND_RADIUS * HAND_RADIUS);
        if (falloff <= 0 || count === MAX_HAND_POINTS) continue;
        handIndex[count] = r * columns + c;
        handWeight[count++] = falloff * falloff;
        total += falloff * falloff;
      }
    }
    if (count === 0) {
      // Coarse grid or the very spine: hold the nearest free point.
      handIndex[0] =
        Math.round(v * (rows - 1)) * columns + Math.max(1, Math.round(u * (columns - 1)));
      handWeight[0] = total = 1;
      count = 1;
    }
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < count; k++) {
      const a = (handWeight[k]! /= total);
      const i = handIndex[k]!;
      x += a * this.x[i]!;
      y += a * this.y[i]!;
      z += a * this.z[i]!;
    }
    this.handCount = count;
    this.handX = x;
    this.handY = y;
    this.handZ = z;
  }

  letGo(): void {
    this.handCount = 0;
  }

  computeNormals(): void {
    const { columns, rows, x, y, z, nx, ny, nz } = this;
    for (let r = 0; r < rows; r++) {
      const up = r > 0 ? -columns : 0;
      const down = r < rows - 1 ? columns : 0;
      for (let c = 0, i = r * columns; c < columns; c++, i++) {
        const a = c > 0 ? i - 1 : i;
        const b = c < columns - 1 ? i + 1 : i;
        const e = i + up;
        const f = i + down;
        const ux = x[b]! - x[a]!;
        const uy = y[b]! - y[a]!;
        const uz = z[b]! - z[a]!;
        const wx = x[f]! - x[e]!;
        const wy = y[f]! - y[e]!;
        const wz = z[f]! - z[e]!;
        const mx = wy * uz - wz * uy;
        const my = wz * ux - wx * uz;
        const mz = wx * uy - wy * ux;
        const s = 1 / (Math.sqrt(mx * mx + my * my + mz * mz) || 1);
        nx[i] = mx * s;
        ny[i] = my * s;
        nz[i] = mz * s;
      }
    }
  }

  /** Forces that vary slowly enough to be applied once per tick: air, internal damping, support slopes. */
  beginTick(): void {
    this.computeNormals();
    this.senseSupport();
    this.dampBending();
  }

  /**
   * Air resistance acts along the normal only: a page slips edge-on but parachutes when flat.
   * Quadratic plate drag is ½ρₐC_d v² with ρₐ = 1.2·10⁻³ g/cm³ and C_d ≈ 1.6. Near the support the air
   * must also squeeze out from underneath, which cushions the landing.
   */
  private senseSupport(): void {
    const { count, x, y, z, vx, vy, vz, nx, ny, nz, near, slopeX, slopeZ, w, material } = this;
    const drag = ((0.5 * 1.2e-3 * 1.6) / material.density) * material.airDrag;
    const cushion = 0.16 / material.density;
    const e = 0.05;
    for (let i = 0; i < count; i++) {
      if (w[i] === 0) continue;
      const xi = x[i]!;
      const zi = z[i]!;
      const h = this.ground(xi, zi);
      const gap = y[i]! - h;
      const speed = Math.abs(vx[i]!) + Math.abs(vy[i]!) + Math.abs(vz[i]!);
      if (gap < 1 + speed * TICK * 1.5) {
        near[i] = 1;
        slopeX[i] = gentler(this.ground(xi + e, zi) - h, h - this.ground(xi - e, zi)) / e;
        slopeZ[i] = gentler(this.ground(xi, zi + e) - h, h - this.ground(xi, zi - e)) / e;
      } else {
        near[i] = 0;
      }
      const vn = vx[i]! * nx[i]! + vy[i]! * ny[i]! + vz[i]! * nz[i]!;
      let rate = 0.4 + drag * Math.abs(vn);
      if (vy[i]! < 0) rate += (cushion * Math.abs(ny[i]!)) / (Math.max(gap, 0) + 0.6);
      const dv = -vn * (1 - 1 / (1 + rate * TICK));
      vx[i] = vx[i]! + dv * nx[i]!;
      vy[i] = vy[i]! + dv * ny[i]!;
      vz[i] = vz[i]! + dv * nz[i]!;
    }
  }

  /** Viscous loss in the fibres: damps the rate of bending while conserving linear and angular momentum. */
  private dampBending(): void {
    const k = (1 - Math.exp(-this.material.damping * TICK)) / 6;
    const { columns, rows } = this;
    for (let r = 0; r < rows; r++) {
      const row = r * columns;
      for (let c = 1; c < columns - 1; c++) this.dampTriple(row + c, 1, k);
    }
    for (let r = 1; r < rows - 1; r++) {
      const row = r * columns;
      for (let c = 1; c < columns; c++) this.dampTriple(row + c, columns, k);
    }
  }

  private dampTriple(i: number, stride: number, k: number): void {
    const a = i - stride;
    const b = i + stride;
    const free = this.w[a] === 0 ? 0 : k;
    this.dampAxis(this.vx, a, i, b, k, free);
    this.dampAxis(this.vy, a, i, b, k, free);
    this.dampAxis(this.vz, a, i, b, k, free);
  }

  private dampAxis(
    v: Float64Array,
    a: number,
    i: number,
    b: number,
    k: number,
    free: number,
  ): void {
    const d = v[a]! - 2 * v[i]! + v[b]!;
    v[a] = v[a]! - free * d;
    v[i] = v[i]! + 2 * k * d;
    v[b] = v[b]! - k * d;
  }

  predict(): void {
    const { count, x, y, z, vx, vy, vz, px, py, pz, w } = this;
    const fall = GRAVITY * H;
    for (let i = 0; i < count; i++) {
      px[i] = x[i]!;
      py[i] = y[i]!;
      pz[i] = z[i]!;
      if (w[i] === 0) continue;
      vy[i] = vy[i]! - fall;
      x[i] = x[i]! + vx[i]! * H;
      y[i] = y[i]! + vy[i]! * H;
      z[i] = z[i]! + vz[i]! * H;
    }
  }

  solve(): void {
    // External pushes come first, so that the stiff solves that follow spread them over the sheet.
    this.solveHand();
    this.solveBending();
    this.solveTwist();
    this.solveContacts();
    this.solveMembrane();
    this.solveTethers();
    this.solveContacts();
  }

  updateVelocities(): void {
    const { count, x, y, z, vx, vy, vz, px, py, pz } = this;
    const rate = 1 / H;
    for (let i = 0; i < count; i++) {
      vx[i] = (x[i]! - px[i]!) * rate;
      vy[i] = (y[i]! - py[i]!) * rate;
      vz[i] = (z[i]! - pz[i]!) * rate;
    }
  }

  private solveHand(): void {
    const { handCount, handIndex, handWeight, x, y, z, w } = this;
    if (handCount === 0) return;
    let cx = -this.handX;
    let cy = -this.handY;
    let cz = -this.handZ;
    let sum = HAND_COMPLIANCE / (H * H);
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      const a = handWeight[k]!;
      cx += a * x[i]!;
      cy += a * y[i]!;
      cz += a * z[i]!;
      sum += a * a * w[i]!;
    }
    let lambda = 1 / sum;
    const force = (Math.sqrt(cx * cx + cy * cy + cz * cz) * lambda) / (H * H);
    if (force > HAND_FORCE) lambda *= HAND_FORCE / force;
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      const s = -lambda * handWeight[k]! * w[i]!;
      x[i] = x[i]! + s * cx;
      y[i] = y[i]! + s * cy;
      z[i] = z[i]! + s * cz;
    }
  }

  /**
   * Bending along each line from the spine to the fore-edge, then along each line from head to foot.
   * Every line obeys (M/h² + K) x = (M/h²) x̃ with the same constant five-band matrix, so one LDLᵀ
   * factorisation, computed at construction, solves them all exactly however stiff the paper is.
   */
  private solveBending(): void {
    for (let r = 0; r < this.rows; r++) this.solveRow(r * this.columns);
    this.solveColumns(this.x, this.along);
    this.solveColumns(this.y, this.along);
    this.solveColumns(this.z, this.along);
  }

  /** Solved relative to the bound edge at `o`, which bending forces cannot see. */
  private solveRow(o: number): void {
    const { x, y, z, loadX, loadY } = this;
    const { l1, l2, pivot, size, inertia } = this.across;
    const ox = x[o]!;
    const oy = y[o]!;
    const oz = z[o]!;
    let x1 = 0;
    let y1 = 0;
    let z1 = 0;
    let x2 = 0;
    let y2 = 0;
    let z2 = 0;
    for (let k = 0; k < size; k++) {
      const i = o + 1 + k;
      // The outermost point carries half the mass of the others.
      const m = k === size - 1 ? inertia / 2 : inertia;
      const a = l1[k]!;
      const b = l2[k]!;
      const qx = m * (x[i]! - ox) + loadX[k + 1]! - a * x1 - b * x2;
      const qy = m * (y[i]! - oy) + loadY[k + 1]! - a * y1 - b * y2;
      const qz = m * (z[i]! - oz) - a * z1 - b * z2;
      x[i] = qx;
      y[i] = qy;
      z[i] = qz;
      x2 = x1;
      y2 = y1;
      z2 = z1;
      x1 = qx;
      y1 = qy;
      z1 = qz;
    }
    x1 = y1 = z1 = x2 = y2 = z2 = 0;
    let a = 0;
    let b = 0;
    for (let k = size - 1; k >= 0; k--) {
      const i = o + 1 + k;
      const d = pivot[k]!;
      const qx = x[i]! * d - a * x1 - b * x2;
      const qy = y[i]! * d - a * y1 - b * y2;
      const qz = z[i]! * d - a * z1 - b * z2;
      x[i] = qx + ox;
      y[i] = qy + oy;
      z[i] = qz + oz;
      x2 = x1;
      y2 = y1;
      z2 = z1;
      x1 = qx;
      y1 = qy;
      z1 = qz;
      a = l1[k]!;
      b = k < size - 1 ? l2[k + 1]! : 0;
    }
  }

  private solveColumns(q: Float64Array, line: BendingLine): void {
    const { columns } = this;
    const { l1, l2, pivot, size, inertia } = line;
    for (let k = 0; k < size; k++) {
      const m = k === 0 || k === size - 1 ? inertia / 2 : inertia;
      const a = k > 0 ? l1[k]! : 0;
      const b = k > 1 ? l2[k]! : 0;
      const up1 = k > 0 ? columns : 0;
      const up2 = k > 1 ? 2 * columns : 0;
      for (let i = k * columns + 1, end = (k + 1) * columns; i < end; i++) {
        q[i] = m * q[i]! - a * q[i - up1]! - b * q[i - up2]!;
      }
    }
    for (let k = size - 1; k >= 0; k--) {
      const d = pivot[k]!;
      const a = k < size - 1 ? l1[k + 1]! : 0;
      const b = k < size - 2 ? l2[k + 2]! : 0;
      const down1 = k < size - 1 ? columns : 0;
      const down2 = k < size - 2 ? 2 * columns : 0;
      for (let i = k * columns + 1, end = (k + 1) * columns; i < end; i++) {
        q[i] = d * q[i]! - a * q[i + down1]! - b * q[i + down2]!;
      }
    }
  }

  /** The mixed term of the plate energy, 2D|x_uv|²: resistance to twisting a cell. */
  private solveTwist(): void {
    const { columns, rows, dx, dz, material, x, y, z, w, stripOrder } = this;
    const alpha = (dx * dz) / (2 * Math.sqrt(material.bendAcross * material.bendAlong) * H * H);
    for (let q = 0; q < rows - 1; q++) {
      const row = stripOrder[q]! * columns;
      for (let c = 0; c < columns - 1; c++) {
        const i = row + c;
        const j = i + 1;
        const k = i + columns;
        const l = k + 1;
        const wi = w[i]!;
        const wj = w[j]!;
        const wk = w[k]!;
        const wl = w[l]!;
        const s = -1 / (wi + wj + wk + wl + alpha);
        const ex = s * (x[i]! - x[j]! - x[k]! + x[l]!);
        const ey = s * (y[i]! - y[j]! - y[k]! + y[l]!);
        const ez = s * (z[i]! - z[j]! - z[k]! + z[l]!);
        x[i] = x[i]! + wi * ex;
        y[i] = y[i]! + wi * ey;
        z[i] = z[i]! + wi * ez;
        x[j] = x[j]! - wj * ex;
        y[j] = y[j]! - wj * ey;
        z[j] = z[j]! - wj * ez;
        x[k] = x[k]! - wk * ex;
        y[k] = y[k]! - wk * ey;
        z[k] = z[k]! - wk * ez;
        x[l] = x[l]! + wl * ex;
        y[l] = y[l]! + wl * ey;
        z[l] = z[l]! + wl * ez;
      }
    }
  }

  private solveMembrane(): void {
    const { columns, rows, dx, dz, stripOrder } = this;
    for (let q = 0; q < rows - 1; q++) {
      this.shearStrip(stripOrder[q]! * columns, 1, columns, columns - 1);
    }
    for (let c = 1; c < columns; c++) this.stretchLine(c, columns, rows - 1, dz);
    for (let r = 0; r < rows; r++) this.stretchLine(r * columns, 1, columns - 1, dx);
  }

  /**
   * Restores the length of all edges on a grid line at once. Neighbouring edges share a point, which
   * makes the system for the Lagrange multipliers tridiagonal; solving it directly carries tension
   * from one end to the other in a single pass, where edge-by-edge relaxation would leave the sheet
   * rubbery.
   */
  private stretchLine(start: number, stride: number, edges: number, rest: number): void {
    const { x, y, z, w, lineX, lineY, lineZ, lineUpper, lineLambda } = this;
    const alpha = EDGE_COMPLIANCE / (H * H);
    let pivotBefore = 0;
    let lambda = 0;
    for (let e = 0, i = start; e < edges; e++, i += stride) {
      const j = i + stride;
      let ex = x[j]! - x[i]!;
      let ey = y[j]! - y[i]!;
      let ez = z[j]! - z[i]!;
      const length = Math.sqrt(ex * ex + ey * ey + ez * ez);
      ex /= length;
      ey /= length;
      ez /= length;
      let coupling = 0;
      let upper = 0;
      if (e > 0) {
        coupling = -w[i]! * (lineX[e - 1]! * ex + lineY[e - 1]! * ey + lineZ[e - 1]! * ez);
        upper = lineUpper[e - 1] = coupling * pivotBefore;
      }
      const pivot = 1 / (w[i]! + w[j]! + alpha - coupling * upper);
      lambda = (length - rest - coupling * lambda) * pivot;
      lineLambda[e] = lambda;
      lineX[e] = ex;
      lineY[e] = ey;
      lineZ[e] = ez;
      pivotBefore = pivot;
    }
    let next = 0;
    for (let e = edges - 1; e >= 0; e--) {
      next = e === edges - 1 ? lineLambda[e]! : lineLambda[e]! - lineUpper[e]! * next;
      const j = start + (e + 1) * stride;
      const k = j - stride;
      const px = next * lineX[e]!;
      const py = next * lineY[e]!;
      const pz = next * lineZ[e]!;
      const wj = w[j]!;
      const wk = w[k]!;
      x[j] = x[j]! - wj * px;
      y[j] = y[j]! - wj * py;
      z[j] = z[j]! - wj * pz;
      x[k] = x[k]! + wk * px;
      y[k] = y[k]! + wk * py;
      z[k] = z[k]! + wk * pz;
    }
  }

  /**
   * Keeps the two diagonals of every cell in a strip equally long, all at once like `stretchLine`.
   * Fixing each diagonal separately would, with the edges, make every cell a rigid plane that could
   * only fold along grid lines.
   *
   * Cells run along `stride`; `side` leads to the strip's other rail. With a = unit(p_l − p_i) and
   * b = unit(p_k − p_j) the gradients are −a at i, +a at l, +b at j, −b at k.
   */
  private shearStrip(start: number, stride: number, side: number, cells: number): void {
    const { x, y, z, w, lineX, lineY, lineZ, lineBX, lineBY, lineBZ, lineUpper, lineLambda } = this;
    const alpha = SHEAR_COMPLIANCE / (H * H);
    let pivotBefore = 0;
    let lambda = 0;
    for (let e = 0, i = start; e < cells; e++, i += stride) {
      const j = i + stride;
      const k = i + side;
      const l = k + stride;
      let ax = x[l]! - x[i]!;
      let ay = y[l]! - y[i]!;
      let az = z[l]! - z[i]!;
      let bx = x[k]! - x[j]!;
      let by = y[k]! - y[j]!;
      let bz = z[k]! - z[j]!;
      const a = Math.sqrt(ax * ax + ay * ay + az * az);
      const b = Math.sqrt(bx * bx + by * by + bz * bz);
      ax /= a;
      ay /= a;
      az /= a;
      bx /= b;
      by /= b;
      bz /= b;
      // The previous cell shares i (its j: gradient +b₋₁) and k (its l: gradient +a₋₁).
      let coupling = 0;
      if (e > 0) {
        coupling =
          -w[i]! * (lineBX[e - 1]! * ax + lineBY[e - 1]! * ay + lineBZ[e - 1]! * az) -
          w[k]! * (lineX[e - 1]! * bx + lineY[e - 1]! * by + lineZ[e - 1]! * bz);
        lineUpper[e - 1] = coupling * pivotBefore;
      }
      const upper = e > 0 ? lineUpper[e - 1]! : 0;
      const pivot = 1 / (w[i]! + w[j]! + w[k]! + w[l]! + alpha - coupling * upper);
      lambda = (a - b - coupling * lambda) * pivot;
      lineLambda[e] = lambda;
      lineX[e] = ax;
      lineY[e] = ay;
      lineZ[e] = az;
      lineBX[e] = bx;
      lineBY[e] = by;
      lineBZ[e] = bz;
      pivotBefore = pivot;
    }
    let next = 0;
    for (let e = cells - 1; e >= 0; e--) {
      next = e === cells - 1 ? lineLambda[e]! : lineLambda[e]! - lineUpper[e]! * next;
      const i = start + e * stride;
      const j = i + stride;
      const k = i + side;
      const l = k + stride;
      const ax = next * lineX[e]!;
      const ay = next * lineY[e]!;
      const az = next * lineZ[e]!;
      const bx = next * lineBX[e]!;
      const by = next * lineBY[e]!;
      const bz = next * lineBZ[e]!;
      const wi = w[i]!;
      const wj = w[j]!;
      const wk = w[k]!;
      const wl = w[l]!;
      x[i] = x[i]! + wi * ax;
      y[i] = y[i]! + wi * ay;
      z[i] = z[i]! + wi * az;
      x[l] = x[l]! - wl * ax;
      y[l] = y[l]! - wl * ay;
      z[l] = z[l]! - wl * az;
      x[j] = x[j]! - wj * bx;
      y[j] = y[j]! - wj * by;
      z[j] = z[j]! - wj * bz;
      x[k] = x[k]! + wk * bx;
      y[k] = y[k]! + wk * by;
      z[k] = z[k]! + wk * bz;
    }
  }

  /**
   * Long-range attachments (Kim et al., 2012): no point can be farther from its place on the spine
   * than the paper between them. This carries tension across the sheet in a single pass.
   */
  private solveTethers(): void {
    const { columns, rows, dx, x, y, z } = this;
    for (let r = 0; r < rows; r++) {
      const o = r * columns;
      const ox = x[o]!;
      const oy = y[o]!;
      const oz = z[o]!;
      for (let c = 2; c < columns; c++) {
        const i = o + c;
        const ex = x[i]! - ox;
        const ey = y[i]! - oy;
        const ez = z[i]! - oz;
        const d2 = ex * ex + ey * ey + ez * ez;
        const reach = c * dx;
        if (d2 <= reach * reach) continue;
        const s = reach / Math.sqrt(d2);
        x[i] = ox + ex * s;
        y[i] = oy + ey * s;
        z[i] = oz + ez * s;
      }
    }
  }

  private solveContacts(): void {
    const { count, x, y, z, px, py, pz, near, slopeX, slopeZ, contactOffset } = this;
    const friction = this.material.friction;
    for (let i = 0; i < count; i++) {
      if (near[i] === 0) continue;
      const depth = this.ground(x[i]!, z[i]!) + contactOffset - y[i]!;
      if (depth <= 0) continue;
      const sx = slopeX[i]!;
      const sz = slopeZ[i]!;
      const ny = 1 / Math.sqrt(1 + sx * sx + sz * sz);
      const nx = -sx * ny;
      const nz = -sz * ny;
      const push = depth * ny;
      let xi = x[i]! + push * nx;
      let yi = y[i]! + push * ny;
      let zi = z[i]! + push * nz;
      const mx = xi - px[i]!;
      const my = yi - py[i]!;
      const mz = zi - pz[i]!;
      const mn = mx * nx + my * ny + mz * nz;
      const tx = mx - mn * nx;
      const ty = my - mn * ny;
      const tz = mz - mn * nz;
      const slip = Math.sqrt(tx * tx + ty * ty + tz * tz);
      const s = slip > friction * push ? (friction * push) / slip : 1;
      xi -= s * tx;
      yi -= s * ty;
      zi -= s * tz;
      x[i] = xi;
      y[i] = yi;
      z[i] = zi;
      // Moving the start point too makes the landing inelastic: pushing out adds no upward velocity.
      const rebound = mn > 0 ? (mn < push ? mn : push) : 0;
      px[i] = px[i]! + rebound * nx;
      py[i] = py[i]! + rebound * ny;
      pz[i] = pz[i]! + rebound * nz;
    }
  }
}

/** One-sided difference that ignores cliffs, such as the edge of a page stack. */
function gentler(a: number, b: number): number {
  return a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b;
}
