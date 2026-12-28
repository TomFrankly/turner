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
/**
 * Substeps per tick are chosen in proportion to the fineness of the grid (this many cm per tick):
 * what a single pass leaves unsolved grows with h² over the mass of a grid point.
 */
const SPACING_PER_TICK = 6.3;
/** cm/s² */
export const GRAVITY = 981;

/**
 * Limit in dyn to the force of the fingers on a corner; 10³ is about one gram-force and a page weighs three.
 * Beyond it the page slips behind the hand. At mid-height it is twice that, since the page then bends
 * over its whole height.
 */
const HAND_FORCE = 8e3;
/** Compliance of the fingertips, cm/dyn. */
const HAND_COMPLIANCE = 1e-5;
/**
 * Radius of the fingertips, cm. They hold a sheet taken at mid-height along all of its height, as if
 * by a rod: paper bends only one way at a time, so what lifts its middle lifts the line through it.
 * The nearer to the head or foot it is taken, the shorter the rod, and the more freely the rest hangs back.
 */
const HAND_RADIUS = 2.2;
/** Half the length of the rod, as a multiple of the distance to the nearer of head and foot. */
const ROD = 1.15;
/**
 * What is added to that for each cm that the fingers reach in from the fore-edge. Only a corner can fold up along
 * a diagonal. Further in there is paper all round, stiffened by its own bend, and the page rises in line
 * with the spine wherever along its height it is held.
 */
const ROD_INSIDE = 5;
/**
 * Torque with which the fingers keep the rod parallel to the spine, dyn·cm per unit of slope. It grows without
 * bound towards mid-height and vanishes at the corners, where the page may hang as it likes.
 */
const HAND_TORQUE = 2e4;
/** Share of the time in which a page let go gives up its bend that the fingers take to part. */
const HANDOVER = 0.25;
/** Rate at which a slope that the page had when it was taken is straightened out, 1/s. */
const STRAIGHTENING = 12;
/**
 * Next to the spine a bound leaf is limp from use: bending stiffness starts at the share `nearBinding` of its
 * material and reaches that of flat paper at this distance, cm.
 */
const GUTTER_REACH = 2.5;
/** Tolerance around the edges of the page stacks, cm; see `ground`. */
const INSET = 0.02;
const OVERHANG = 0.3;
/** Fore-edges reach differently far, depending on the bend each leaf makes at the gutter. */
const FANNING = 0.7;

/**
 * In-plane compliances, cm/dyn. Real paper is some thousand times stiffer still; these keep strain
 * well below what the eye can see while letting a cell's edges and diagonals be chords of a curve,
 * which are shorter than the paper along them by dx²/24R², up to 0.2 % in the tightest curls.
 */
const ANTICIPATION = 0.4;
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
  readonly substeps: number;
  /** Length of a substep, s. */
  private readonly h: number;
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

  /**
   * Resistance of the air squeezed between the sheet and what it nears, g/(cm²·s) at 1 cm, and
   * whether it also resists parting, as it does until air has flowed back in.
   */
  cushion = 0.28;
  clinging = false;

  /** Hand: held points, their weights (summing to 1), and where the fingertips are. */
  handCount = 0;
  handX = 0;
  handY = 0;
  handZ = 0;
  /** Distance along the spine from the point asked for to the middle of what is held, on the flat sheet. */
  handShift = 0;
  private readonly handIndex: Int32Array;
  private readonly handWeight: Float64Array;
  /** Distance of each held point along the rod from their mean, over their mean square distance, 1/cm. */
  private readonly handLever: Float64Array;
  /** Slope of the rod against the spine, dx/dz and dy/dz, that the fingers have in mind. */
  private handSlopeX = 0;
  private handSlopeY = 0;
  /** Compliance of the fingers to a change of slope, 1/(dyn·cm); infinite where they leave it free. */
  private slopeCompliance = Infinity;
  /** Most that the fingers can push, dyn. */
  private handForce = HAND_FORCE;

  /**
   * Forces on each point across and along the grain that would keep a page let go as bent as it was, and the
   * share of them that acts. See `part`.
   */
  private readonly keptAcross: Float64Array[];
  private readonly keptAlong: Float64Array[];
  private kept = 0;
  /**
   * How far the fingers moved each point that they hold in the last tick; after they have parted also the
   * share of it that is left, the time since then, and the time in which the bend halves.
   */
  private readonly partingX: Float64Array;
  private readonly partingY: Float64Array;
  private readonly partingZ: Float64Array;
  private parting = 0;
  private partingAge = 0;
  private partingTime = 0;
  private noting = false;

  private across!: BendingLine;
  private along!: BendingLine;
  private stiffness = NaN;
  private readonly hinge: number;
  /**
   * How the leaf lies on the right and on the left: first strip, then second differences, per column.
   */
  private readonly restX: Float64Array[];
  private readonly restY: Float64Array[];
  private readonly restLength: Float64Array[];
  /** The same shape as points relative to the spine. */
  private readonly shapeX: Float64Array[];
  private readonly shapeY: Float64Array[];
  /** Current length of each strip between two columns, and their sum from the spine to a column. */
  private readonly strip: Float64Array;
  private readonly reach: Float64Array;
  private readonly stripAlong: Float64Array;
  /** Force that this rest shape puts on each column of a row. */
  private readonly loadX: Float64Array;
  private readonly loadY: Float64Array;
  /** Spine and support heights for which the rest shape was last computed. */
  private readonly profile = new Float64Array(22).fill(NaN);
  private readonly point = { x: 0, y: 0 };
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
  /** Displacement of each point by in-plane forces during the last substep. */
  private readonly tensionX: Float64Array;
  private readonly tensionY: Float64Array;
  private readonly tensionZ: Float64Array;
  /** Where the support was last sampled under each point. */
  private readonly seenX: Float64Array;
  private readonly seenY: Float64Array;
  private readonly seenZ: Float64Array;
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
    this.substeps = Math.max(4, Math.round(SPACING_PER_TICK / Math.min(this.dx, this.dz)));
    this.h = TICK / this.substeps;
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
    this.tensionX = array();
    this.tensionY = array();
    this.tensionZ = array();
    this.seenX = array();
    this.seenY = array();
    this.seenZ = array();
    this.handIndex = new Int32Array(n);
    this.handWeight = array();
    this.handLever = array();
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

    this.keptAcross = [array(), array(), array()];
    this.keptAlong = [array(), array(), array()];
    this.partingX = array();
    this.partingY = array();
    this.partingZ = array();
    this.restX = [scratch(), scratch()];
    this.restY = [scratch(), scratch()];
    this.restLength = [scratch(), scratch()];
    this.shapeX = [scratch(), scratch()];
    this.shapeY = [scratch(), scratch()];
    this.strip = scratch();
    this.reach = scratch();
    this.loadX = scratch();
    this.loadY = scratch();
    this.drapeX = scratch();
    this.drapeY = scratch();

    const { dx, dz } = this;
    this.stripAlong = scratch().fill(dz);
    const mass = material.density * dx * dz;
    this.hinge = (material.gutter * dz) / (dx * dx);
    this.stiffen(1);
    for (let r = 0; r < rows; r++) {
      for (let c = 1; c < columns; c++) {
        const share = (c === columns - 1 ? 0.5 : 1) * (r === 0 || r === rows - 1 ? 0.5 : 1);
        this.w[r * columns + c] = 1 / (mass * share);
      }
    }
  }

  /** Makes the paper this many times as stiff as its material. */
  stiffen(factor: number): void {
    if (factor === this.stiffness) return;
    this.stiffness = factor;
    const { columns, rows, dx, dz, material } = this;
    const inertia = (material.density * dx * dz) / (this.h * this.h);
    const stiffAcross = new Float64Array(columns - 2);
    for (let c = 1; c < columns - 1; c++) {
      const t = Math.min((c * dx) / GUTTER_REACH, 1);
      const limp = material.nearBinding + (1 - material.nearBinding) * t * t * (3 - 2 * t);
      stiffAcross[c - 1] = (factor * limp * material.bendAcross * dz) / dx ** 3;
    }
    const stiffAlong = new Float64Array(rows - 2).fill(
      (factor * material.bendAlong * dx) / dz ** 3,
    );
    this.across = factorBendingLine(columns - 1, inertia, stiffAcross, this.hinge);
    this.along = factorBendingLine(rows, inertia, stiffAlong);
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
   * receive a point per column. Unless the support knows better, each strip goes in the lowest
   * direction that keeps it off the ground.
   */
  drape(direction: 1 | -1, z: number, outX: Float64Array, outY: Float64Array): void {
    const { columns, dx, contactOffset, support, point } = this;
    if (support.restPoint) {
      const side = direction > 0 ? 'right' : 'left';
      support.restPoint(side, 0, point);
      const offsetX = this.spineX - point.x;
      const offsetY = this.spineY - point.y;
      for (let c = 0; c < columns; c++) {
        support.restPoint(side, c / (columns - 1), point);
        outX[c] = point.x + offsetX;
        outY[c] = point.y + offsetY;
      }
      return;
    }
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

  /**
   * By how much the way from the spine to a point (x, y) relative to it, over the shoulder of the stack
   * on that side, is longer than the straight line.
   */
  detour(x: number, y: number): number {
    const side = x < 0 ? 1 : 0;
    const restX = this.shapeX[side]!;
    const restY = this.shapeY[side]!;
    const length = Math.hypot(x, y);
    let along = 0;
    for (let c = 0; c < this.columns - 1; c++) {
      const ax = x - restX[c]!;
      const ay = y - restY[c]!;
      const ex = restX[c + 1]! - restX[c]!;
      const ey = restY[c + 1]! - restY[c]!;
      // Seen from here, is the point above the stack?
      const above = (ex * ay - ey * ax) * (side === 0 ? 1 : -1) >= 0;
      if (above) return along + Math.hypot(ax, ay) - length;
      along += Math.hypot(ex, ey);
    }
    return 0;
  }

  private profileChanged(): boolean {
    const { profile, spineX, spineY, width } = this;
    let changed = profile[0] !== spineX || profile[1] !== spineY;
    profile[0] = spineX;
    profile[1] = spineY;
    const probes = (profile.length - 2) / 2;
    for (let k = 0; k < 2 * probes; k++) {
      // Denser towards the gutter, where the stacks curve.
      const t = ((k >> 1) + 1) / probes;
      const h = this.ground(spineX + (k % 2 === 0 ? 1 : -1) * 0.95 * width * t * t, 0);
      if (Math.abs(h - profile[k + 2]!) < 1e-4) continue; // False for the initial NaN.
      profile[k + 2] = h;
      changed = true;
    }
    return changed;
  }

  /** Looks up again how the leaf would lie on either side; see `setTurned`. */
  learnSupport(): void {
    if (!this.profileChanged()) return;
    const { columns, drapeX, drapeY } = this;
    for (let side = 0; side < 2; side++) {
      this.drape(side === 0 ? 1 : -1, 0, drapeX, drapeY);
      const outX = this.restX[side]!;
      const outY = this.restY[side]!;
      outX[0] = drapeX[1]! - drapeX[0]!;
      outY[0] = drapeY[1]! - drapeY[0]!;
      for (let c = 0; c < columns; c++) {
        this.shapeX[side]![c] = drapeX[c]! - drapeX[0]!;
        this.shapeY[side]![c] = drapeY[c]! - drapeY[0]!;
      }
      const lengths = this.restLength[side]!;
      for (let c = 0; c < columns - 1; c++) {
        lengths[c] = Math.hypot(drapeX[c + 1]! - drapeX[c]!, drapeY[c + 1]! - drapeY[c]!);
      }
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
    // Where the leaf curves tightly, the straight strips of the grid are shorter than the paper.
    let reach = 0;
    for (let c = 0; c < this.columns - 1; c++) {
      this.reach[c] = reach;
      this.strip[c] = mix(this.restLength, c, left);
      reach += this.strip[c]!;
    }
    this.reach[this.columns - 1] = reach;
    loadX[1] = this.hinge * mix(restX, 0, left);
    loadY[1] = this.hinge * mix(restY, 0, left);
    for (let c = 1; c < this.columns - 1; c++) {
      const bx = across.stiffness[c - 1]! * mix(restX, c, left);
      const by = across.stiffness[c - 1]! * mix(restY, c, left);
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
    const inside = Math.max(this.width - centreX - HAND_RADIUS, 0);
    const rod = ROD * Math.min(centreZ, this.height - centreZ) + ROD_INSIDE * inside;
    let count = 0;
    let total = 0;
    const c0 = Math.max(1, Math.floor((centreX - HAND_RADIUS) / dx));
    const c1 = Math.min(columns - 1, Math.ceil((centreX + HAND_RADIUS) / dx));
    for (let r = 0; r < rows; r++) {
      const b = Math.max(Math.abs(r * dz - centreZ) - rod, 0);
      for (let c = c0; c <= c1; c++) {
        const a = c * dx - centreX;
        const falloff = 1 - (a * a + b * b) / (HAND_RADIUS * HAND_RADIUS);
        if (falloff <= 0) continue;
        const i = r * columns + c;
        // The rows at head and foot have half the mass; an even pull should not bend them up.
        const weight = falloff * falloff * (r === 0 || r === rows - 1 ? 0.5 : 1);
        handIndex[count] = i;
        handWeight[count++] = weight;
        total += weight;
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
    this.handShift = -centreZ;
    for (let k = 0; k < count; k++) {
      const a = (handWeight[k]! /= total);
      const i = handIndex[k]!;
      x += a * this.x[i]!;
      y += a * this.y[i]!;
      z += a * this.z[i]!;
      this.handShift += a * Math.floor(i / columns) * dz;
    }
    this.handCount = count;
    this.handX = x;
    this.handY = y;
    this.handZ = z;
    this.parting = 0;
    const share = Math.min(rod / (this.height / 2), 1);
    this.handForce = HAND_FORCE * (1 + share);
    this.holdSlope(share);
  }

  /** @param share length of the rod as a share of the height of the page */
  private holdSlope(share: number): void {
    const { columns, dz, handCount, handIndex, handWeight, handLever } = this;
    this.handSlopeX = this.handSlopeY = 0;
    this.slopeCompliance = (1 - share) / (HAND_TORQUE * share * share);
    if (!(this.slopeCompliance < Infinity)) return;
    let mean = 0;
    let square = 0;
    for (let k = 0; k < handCount; k++) {
      const s = Math.floor(handIndex[k]! / columns) * dz;
      mean += handWeight[k]! * s;
      square += handWeight[k]! * s * s;
    }
    square -= mean * mean;
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      const lever = (Math.floor(i / columns) * dz - mean) / square;
      handLever[k] = lever;
      this.handSlopeX += handWeight[k]! * lever * this.x[i]!;
      this.handSlopeY += handWeight[k]! * lever * this.y[i]!;
    }
  }

  letGo(): void {
    this.handCount = 0;
    this.parting = 0;
  }

  /**
   * The fingers part. A bent page is not let spring straight at once: the air on both sides of it and the
   * loss in its fibres hold it back, so that it gives up half of its bend in `time` s. This is done by forces
   * that balance those of the bend it had, and wane. The force of the fingers, now tied to the page
   * instead of a place, bridges the moment in which these take over, so that nothing jumps.
   */
  part(time: number): void {
    if (!(time > 0)) return this.letGo();
    this.parting = 1;
    this.partingAge = 0;
    this.partingTime = time;
    this.noting = true;
  }

  /** Those forces wane, and turn with the page by `angle` about the spine. */
  private easeParting(angle: number): void {
    if (this.parting === 0) {
      // What the fingers do in this tick is about to be added up.
      this.partingX.fill(0, 0, this.handCount);
      this.partingY.fill(0, 0, this.handCount);
      this.partingZ.fill(0, 0, this.handCount);
    }
    // In the first tick the fingers act as in the last one, and the bend is yet to be noted.
    if (this.partingTime === 0 || this.noting) return;
    this.partingAge += TICK;
    const held = waning(this.partingAge / this.partingTime);
    if (held < 1e-3) {
      this.kept = this.partingTime = 0;
      if (this.parting > 0) this.letGo();
      return;
    }
    if (this.parting > 0) {
      this.parting = waning(this.partingAge / (HANDOVER * this.partingTime));
      if (this.parting < 1e-3) this.letGo();
    }
    this.kept = held - this.parting;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (const [fx, fy] of [
      [this.partingX, this.partingY],
      this.keptAcross as [Float64Array, Float64Array],
      this.keptAlong as [Float64Array, Float64Array],
    ] as const) {
      for (let i = 0; i < fx.length; i++) {
        const x = fx[i]!;
        const y = fy[i]!;
        fx[i] = x * cos - y * sin;
        fy[i] = x * sin + y * cos;
      }
    }
    this.balance();
  }

  /**
   * What holds a page in its bend acts within it and does not turn it about the spine. Noted for one shape and
   * applied to another, the forces would, so that much is taken out of them.
   */
  private balance(): void {
    const { count, x, y, spineX, spineY, keptAcross, keptAlong } = this;
    const [acrossX, acrossY] = keptAcross as [Float64Array, Float64Array];
    const [alongX, alongY] = keptAlong as [Float64Array, Float64Array];
    let torque = 0;
    let inertia = 0;
    for (let i = 0; i < count; i++) {
      const rx = x[i]! - spineX;
      const ry = y[i]! - spineY;
      torque += rx * (acrossY[i]! + alongY[i]!) - ry * (acrossX[i]! + alongX[i]!);
      inertia += rx * rx + ry * ry;
    }
    const spin = torque / inertia;
    for (let i = 0; i < count; i++) {
      acrossX[i] = acrossX[i]! + spin * (y[i]! - spineY);
      acrossY[i] = acrossY[i]! - spin * (x[i]! - spineX);
    }
  }

  /**
   * Notes the forces of the bend across the grain (`stride` 1) or along it, as they were in the solve that has
   * just been done: later in the substep other constraints move the points a little.
   */
  private noteBend(forces: Float64Array[], stride: number): void {
    const { count, columns, rows, hinge, across, along, loadX, loadY } = this;
    [this.x, this.y, this.z].forEach((q, axis) => {
      const force = forces[axis]!.fill(0);
      const load = axis === 0 ? loadX : axis === 1 ? loadY : undefined;
      for (let i = 0; i < count; i++) {
        const c = i % columns;
        const r = (i - c) / columns;
        if (c === 0) continue;
        if (stride > 1) {
          if (r > 0 && r < rows - 1) addBend(q, force, i, stride, along.stiffness[r - 1]!);
          continue;
        }
        if (load) force[i] = force[i]! - load[c]!;
        if (c === 1) force[i] = force[i]! + hinge * (q[i]! - q[i - 1]!);
        if (c < columns - 1) addBend(q, force, i, 1, across.stiffness[c - 1]!);
      }
    });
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
  beginTick(spin: number): void {
    this.easeParting(spin * TICK);
    const kept = Math.exp(-STRAIGHTENING * TICK);
    this.handSlopeX *= kept;
    this.handSlopeY *= kept;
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
    const { seenX, seenY, seenZ } = this;
    const drag = ((0.5 * 1.2e-3 * 1.6) / material.density) * material.airDrag;
    const cushion = this.cushion / material.density;
    const e = 0.05;
    for (let i = 0; i < count; i++) {
      if (w[i] === 0) continue;
      const xi = x[i]!;
      const zi = z[i]!;
      const h = this.ground(xi, zi);
      seenX[i] = xi;
      seenY[i] = h;
      seenZ[i] = zi;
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
      if (this.clinging || vy[i]! < 0)
        rate += (cushion * Math.abs(ny[i]!)) / (Math.max(gap, 0) + 0.6);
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

  /** One substep, up to the new positions; `updateVelocities` completes it. */
  advance(): void {
    this.predict();
    this.solve();
  }

  private predict(): void {
    const { count, x, y, z, vx, vy, vz, px, py, pz, w, h } = this;
    const fall = GRAVITY * h;
    for (let i = 0; i < count; i++) {
      px[i] = x[i]!;
      py[i] = y[i]!;
      pz[i] = z[i]!;
      if (w[i] === 0) continue;
      vy[i] = vy[i]! - fall;
      x[i] = x[i]! + vx[i]! * h;
      y[i] = y[i]! + vy[i]! * h;
      z[i] = z[i]! + vz[i]! * h;
    }
  }

  private solve(): void {
    this.anticipateTension();
    // External pushes come first, so that the stiff solves that follow spread them over the sheet.
    this.solveHand();
    this.solveBending();
    this.solveTwist();
    this.solveContacts(false);
    this.markTension();
    this.solveMembrane();
    this.recordTension();
    this.solveTethers();
    this.solveContacts(true);
  }

  /**
   * In-plane forces change little from one substep to the next. Starting each solve from a share of
   * the displacement they caused last time, the single pass only has to correct the difference. A
   * share beyond about 0.6 would make the alternating solves overshoot and diverge.
   */
  private anticipateTension(): void {
    const { count, x, y, z, tensionX, tensionY, tensionZ } = this;
    for (let i = 0; i < count; i++) {
      x[i] = x[i]! + (tensionX[i] = ANTICIPATION * tensionX[i]!);
      y[i] = y[i]! + (tensionY[i] = ANTICIPATION * tensionY[i]!);
      z[i] = z[i]! + (tensionZ[i] = ANTICIPATION * tensionZ[i]!);
    }
  }
  private markTension(): void {
    const { count, x, y, z, tensionX, tensionY, tensionZ } = this;
    for (let i = 0; i < count; i++) {
      tensionX[i] = tensionX[i]! - x[i]!;
      tensionY[i] = tensionY[i]! - y[i]!;
      tensionZ[i] = tensionZ[i]! - z[i]!;
    }
  }
  private recordTension(): void {
    const { count, x, y, z, tensionX, tensionY, tensionZ } = this;
    for (let i = 0; i < count; i++) {
      tensionX[i] = tensionX[i]! + x[i]!;
      tensionY[i] = tensionY[i]! + y[i]!;
      tensionZ[i] = tensionZ[i]! + z[i]!;
    }
  }

  /** Forgets all motion. */
  still(): void {
    this.kept = this.partingTime = 0;
    this.noting = false;
    this.vx.fill(0);
    this.vy.fill(0);
    this.vz.fill(0);
    this.tensionX.fill(0);
    this.tensionY.fill(0);
    this.tensionZ.fill(0);
  }

  updateVelocities(): void {
    const { count, x, y, z, vx, vy, vz, px, py, pz } = this;
    const rate = 1 / this.h;
    for (let i = 0; i < count; i++) {
      vx[i] = (x[i]! - px[i]!) * rate;
      vy[i] = (y[i]! - py[i]!) * rate;
      vz[i] = (z[i]! - pz[i]!) * rate;
    }
  }

  private solveHand(): void {
    const { handCount, handIndex, partingX, partingY, partingZ, parting, x, y, z } = this;
    if (handCount === 0) return;
    if (parting === 0) return this.gripHand();
    const share = parting / this.substeps;
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      x[i] = x[i]! + share * partingX[k]!;
      y[i] = y[i]! + share * partingY[k]!;
      z[i] = z[i]! + share * partingZ[k]!;
    }
  }

  private gripHand(): void {
    const { handCount, handIndex, handWeight, partingX, partingY, partingZ, x, y, z, w } = this;
    let cx = -this.handX;
    let cy = -this.handY;
    let cz = -this.handZ;
    let sum = HAND_COMPLIANCE / (this.h * this.h);
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      const a = handWeight[k]!;
      cx += a * x[i]!;
      cy += a * y[i]!;
      cz += a * z[i]!;
      sum += a * a * w[i]!;
      partingX[k] = partingX[k]! - x[i]!;
      partingY[k] = partingY[k]! - y[i]!;
      partingZ[k] = partingZ[k]! - z[i]!;
    }
    let lambda = 1 / sum;
    const force = (Math.sqrt(cx * cx + cy * cy + cz * cz) * lambda) / (this.h * this.h);
    if (force > this.handForce) lambda *= this.handForce / force;
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      const s = -lambda * handWeight[k]! * w[i]!;
      x[i] = x[i]! + s * cx;
      y[i] = y[i]! + s * cy;
      z[i] = z[i]! + s * cz;
    }
    if (this.slopeCompliance < Infinity) this.solveSlope();
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      partingX[k] = partingX[k]! + x[i]!;
      partingY[k] = partingY[k]! + y[i]!;
      partingZ[k] = partingZ[k]! + z[i]!;
    }
  }

  private solveSlope(): void {
    const { handCount, handIndex, handWeight, handLever, x, y, w } = this;
    let cx = -this.handSlopeX;
    let cy = -this.handSlopeY;
    let sum = this.slopeCompliance / (this.h * this.h);
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      const a = handWeight[k]! * handLever[k]!;
      cx += a * x[i]!;
      cy += a * y[i]!;
      sum += a * a * w[i]!;
    }
    for (let k = 0; k < handCount; k++) {
      const i = handIndex[k]!;
      const s = (-handWeight[k]! * handLever[k]! * w[i]!) / sum;
      x[i] = x[i]! + s * cx;
      y[i] = y[i]! + s * cy;
    }
  }

  /**
   * Bending along each line from the spine to the fore-edge, then along each line from head to foot.
   * Every line obeys (M/h² + K) x = (M/h²) x̃ with the same constant five-band matrix, so one LDLᵀ
   * factorisation, computed at construction, solves them all exactly however stiff the paper is.
   */
  private solveBending(): void {
    const { along, keptAcross, keptAlong } = this;
    const { noting } = this;
    for (let r = 0; r < this.rows; r++) this.solveRow(r * this.columns);
    if (noting) this.noteBend(keptAcross, 1);
    this.solveColumns(this.x, along, keptAlong[0]!);
    this.solveColumns(this.y, along, keptAlong[1]!);
    this.solveColumns(this.z, along, keptAlong[2]!);
    if (noting) this.noteBend(keptAlong, this.columns);
    this.noting = false;
  }

  /** Solved relative to the bound edge at `o`, which bending forces cannot see. */
  private solveRow(o: number): void {
    const { x, y, z, loadX, loadY, kept } = this;
    const [keptX, keptY, keptZ] = this.keptAcross as [Float64Array, Float64Array, Float64Array];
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
      const qx = m * (x[i]! - ox) + loadX[k + 1]! + kept * keptX[i]! - a * x1 - b * x2;
      const qy = m * (y[i]! - oy) + loadY[k + 1]! + kept * keptY[i]! - a * y1 - b * y2;
      const qz = m * (z[i]! - oz) + kept * keptZ[i]! - a * z1 - b * z2;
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

  private solveColumns(q: Float64Array, line: BendingLine, force: Float64Array): void {
    const { columns, kept } = this;
    const { l1, l2, pivot, size, inertia } = line;
    for (let k = 0; k < size; k++) {
      const m = k === 0 || k === size - 1 ? inertia / 2 : inertia;
      const a = k > 0 ? l1[k]! : 0;
      const b = k > 1 ? l2[k]! : 0;
      const up1 = k > 0 ? columns : 0;
      const up2 = k > 1 ? 2 * columns : 0;
      for (let i = k * columns + 1, end = (k + 1) * columns; i < end; i++) {
        q[i] = m * q[i]! + kept * force[i]! - a * q[i - up1]! - b * q[i - up2]!;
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
    const alpha =
      (dx * dz) /
      (2 * this.stiffness * Math.sqrt(material.bendAcross * material.bendAlong) * this.h * this.h);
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
    const { columns, rows, stripOrder, strip, stripAlong } = this;
    for (let q = 0; q < rows - 1; q++) {
      this.shearStrip(stripOrder[q]! * columns);
    }
    for (let c = 1; c < columns; c++) this.stretchLine(c, columns, rows - 1, stripAlong);
    for (let r = 0; r < rows; r++) this.stretchLine(r * columns, 1, columns - 1, strip);
  }

  /**
   * Restores the length of all edges on a grid line at once. Neighbouring edges share a point, which
   * makes the system for the Lagrange multipliers tridiagonal; solving it directly carries tension
   * from one end to the other in a single pass, where edge-by-edge relaxation would leave the sheet
   * rubbery.
   */
  private stretchLine(start: number, stride: number, edges: number, rest: Float64Array): void {
    const { x, y, z, w, lineX, lineY, lineZ, lineUpper, lineLambda } = this;
    const alpha = EDGE_COMPLIANCE / (this.h * this.h);
    let xi = x[start]!;
    let yi = y[start]!;
    let zi = z[start]!;
    let wi = w[start]!;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let pivot = 0;
    let lambda = 0;
    for (let e = 0, j = start + stride; e < edges; e++, j += stride) {
      const xj = x[j]!;
      const yj = y[j]!;
      const zj = z[j]!;
      const wj = w[j]!;
      let ex = xj - xi;
      let ey = yj - yi;
      let ez = zj - zi;
      const length = Math.sqrt(ex * ex + ey * ey + ez * ez);
      const inverse = 1 / length;
      ex *= inverse;
      ey *= inverse;
      ez *= inverse;
      const coupling = -wi * (nx * ex + ny * ey + nz * ez);
      const upper = coupling * pivot;
      pivot = 1 / (wi + wj + alpha - coupling * upper);
      lambda = (length - rest[e]! - coupling * lambda) * pivot;
      // Belongs to the previous edge; stored one place later.
      lineUpper[e] = upper;
      lineLambda[e] = lambda;
      lineX[e] = nx = ex;
      lineY[e] = ny = ey;
      lineZ[e] = nz = ez;
      xi = xj;
      yi = yj;
      zi = zj;
      wi = wj;
    }
    // Backwards, moving each point by the difference of the pulls of its two edges.
    let next = 0;
    let upper = 0;
    let fx = 0;
    let fy = 0;
    let fz = 0;
    let j = start + edges * stride;
    for (let e = edges - 1; e >= 0; e--, j -= stride) {
      next = lineLambda[e]! - upper * next;
      upper = lineUpper[e]!;
      const gx = next * lineX[e]!;
      const gy = next * lineY[e]!;
      const gz = next * lineZ[e]!;
      const wj = w[j]!;
      x[j] = x[j]! + wj * (fx - gx);
      y[j] = y[j]! + wj * (fy - gy);
      z[j] = z[j]! + wj * (fz - gz);
      fx = gx;
      fy = gy;
      fz = gz;
    }
    const w0 = w[start]!;
    x[start] = x[start]! + w0 * fx;
    y[start] = y[start]! + w0 * fy;
    z[start] = z[start]! + w0 * fz;
  }

  /**
   * Keeps the two diagonals of every cell in a strip equally long, all at once like `stretchLine`.
   * Fixing each diagonal separately would, with the edges, make every cell a rigid plane that could
   * only fold along grid lines.
   *
   * A cell has corners i, j on the upper row and k, l below. With a = unit(p_l − p_i) and
   * b = unit(p_k − p_j), the gradients are −a at i, +a at l, +b at j, −b at k.
   */
  private shearStrip(start: number): void {
    const { columns, x, y, z, w, lineX, lineY, lineZ, lineBX, lineBY, lineBZ } = this;
    const { lineUpper, lineLambda } = this;
    const alpha = SHEAR_COMPLIANCE / (this.h * this.h);
    const cells = columns - 1;
    let i = start;
    let k = start + columns;
    let xi = x[i]!;
    let yi = y[i]!;
    let zi = z[i]!;
    let wi = w[i]!;
    let xk = x[k]!;
    let yk = y[k]!;
    let zk = z[k]!;
    let wk = w[k]!;
    let ax = 0;
    let ay = 0;
    let az = 0;
    let bx = 0;
    let by = 0;
    let bz = 0;
    let pivot = 0;
    let lambda = 0;
    for (let e = 0; e < cells; e++) {
      const xj = x[++i]!;
      const yj = y[i]!;
      const zj = z[i]!;
      const wj = w[i]!;
      const xl = x[++k]!;
      const yl = y[k]!;
      const zl = z[k]!;
      const wl = w[k]!;
      let cx = xl - xi;
      let cy = yl - yi;
      let cz = zl - zi;
      let dx = xk - xj;
      let dy = yk - yj;
      let dz = zk - zj;
      const a = Math.sqrt(cx * cx + cy * cy + cz * cz);
      const b = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const ia = 1 / a;
      const ib = 1 / b;
      cx *= ia;
      cy *= ia;
      cz *= ia;
      dx *= ib;
      dy *= ib;
      dz *= ib;
      // The previous cell's j and l, with gradients +b and +a there, are this one's i and k.
      const coupling = -wi * (bx * cx + by * cy + bz * cz) - wk * (ax * dx + ay * dy + az * dz);
      const upper = coupling * pivot;
      pivot = 1 / (wi + wj + wk + wl + alpha - coupling * upper);
      lambda = (a - b - coupling * lambda) * pivot;
      lineUpper[e] = upper;
      lineLambda[e] = lambda;
      lineX[e] = ax = cx;
      lineY[e] = ay = cy;
      lineZ[e] = az = cz;
      lineBX[e] = bx = dx;
      lineBY[e] = by = dy;
      lineBZ[e] = bz = dz;
      xi = xj;
      yi = yj;
      zi = zj;
      wi = wj;
      xk = xl;
      yk = yl;
      zk = zl;
      wk = wl;
    }
    let next = 0;
    let upper = 0;
    // Pulls of the cell to the right on its i and k.
    ax = ay = az = bx = by = bz = 0;
    for (let e = cells - 1; e >= 0; e--, i--, k--) {
      next = lineLambda[e]! - upper * next;
      upper = lineUpper[e]!;
      const cx = next * lineX[e]!;
      const cy = next * lineY[e]!;
      const cz = next * lineZ[e]!;
      const dx = next * lineBX[e]!;
      const dy = next * lineBY[e]!;
      const dz = next * lineBZ[e]!;
      const wj = w[i]!;
      x[i] = x[i]! + wj * (ax - dx);
      y[i] = y[i]! + wj * (ay - dy);
      z[i] = z[i]! + wj * (az - dz);
      const wl = w[k]!;
      x[k] = x[k]! + wl * (bx - cx);
      y[k] = y[k]! + wl * (by - cy);
      z[k] = z[k]! + wl * (bz - cz);
      ax = cx;
      ay = cy;
      az = cz;
      bx = dx;
      by = dy;
      bz = dz;
    }
    // What remains acts on the first column, which the binding holds.
  }

  /**
   * Long-range attachments (Kim et al., 2012): no point can be farther from its place on the spine
   * than the paper between them. This carries tension across the sheet in a single pass.
   */
  private solveTethers(): void {
    const { columns, rows, x, y, z } = this;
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
        const reach = this.reach[c]!;
        if (d2 <= reach * reach) continue;
        const s = reach / Math.sqrt(d2);
        x[i] = ox + ex * s;
        y[i] = oy + ey * s;
        z[i] = oz + ez * s;
      }
    }
  }

  /**
   * Runs before the membrane, so that inextensibility has the last word about the footing it was
   * given, and once more after it, so that nothing is left below ground. The first pass extrapolates
   * the ground seen by the last one (`exact`), which spares half of the support's evaluations.
   */
  private solveContacts(exact: boolean): void {
    const { count, columns, x, y, z, px, py, pz, near, slopeX, slopeZ, contactOffset } = this;
    const { seenX, seenY, seenZ } = this;
    const friction = this.material.friction;
    for (let i = 0; i < count; i++) {
      if (near[i] === 0) continue;
      const sx = slopeX[i]!;
      const sz = slopeZ[i]!;
      let ground: number;
      if (exact) {
        seenX[i] = x[i]!;
        seenZ[i] = z[i]!;
        ground = seenY[i] = this.ground(x[i]!, z[i]!);
      } else {
        ground = seenY[i]! + sx * (x[i]! - seenX[i]!) + sz * (z[i]! - seenZ[i]!);
      }
      const depth = ground + contactOffset - y[i]!;
      if (depth <= 0) continue;
      const ny = 1 / Math.sqrt(1 + sx * sx + sz * sz);
      const nx = -sx * ny;
      const nz = -sz * ny;
      // Inside the gutter the ground is nearly a wall, and the first strip cannot dodge it; easing it
      // out over a few substeps keeps it from chattering.
      const push = (i % columns === 1 ? 0.3 : 1) * depth * ny;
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

/** Adds to `force` what holds the points on either side of `i` in their bend. */
function addBend(
  q: Float64Array,
  force: Float64Array,
  i: number,
  stride: number,
  stiffness: number,
): void {
  const f = stiffness * (q[i - stride]! - 2 * q[i]! + q[i + stride]!);
  force[i - stride] = force[i - stride]! + f;
  force[i] = force[i]! - 2 * f;
  force[i + stride] = force[i + stride]! + f;
}

/** Falls from 1 at 0, with no slope at first, to ½ at 1 and a tenth at 2.3. */
function waning(age: number): number {
  const t = 1.678 * age;
  return (1 + t) * Math.exp(-t);
}

/** One-sided difference that ignores cliffs, such as the edge of a page stack. */
function gentler(a: number, b: number): number {
  return a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b;
}

/** Blend at column `c` between the values for the right side and those for the left. */
function mix(rest: Float64Array[], c: number, left: number): number {
  return rest[0]![c]! * (1 - left) + rest[1]![c]! * left;
}
