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
export const SUBSTEPS = 10;
const H = TICK / SUBSTEPS;
const GRAVITY = 981;

/** Hand force limit in dyn; 5·10⁴ is about 50 grams-force. Beyond it the page slips behind the hand. */
const HAND_FORCE = 5e4;
/** Compliance of the fingertips, cm/dyn. */
const HAND_COMPLIANCE = 2e-6;
const HAND_RADIUS = 1.5;
const MAX_HAND_POINTS = 96;

/**
 * An edge may shorten slightly, because the chord of a bent strip is shorter than the paper along it
 * (by dx²/24R², 0.2 % for the tightest curls). It resists with this fraction of a rigid correction.
 */
const COMPRESSION_STIFFNESS = 0.35;
const SHEAR_STIFFNESS = 0.6;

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

  private readonly slopeX: Float64Array;
  private readonly slopeZ: Float64Array;
  private readonly near: Uint8Array;
  private substepIndex = 0;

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
    const mass = material.density * this.dx * this.dz;
    for (let r = 0; r < rows; r++) {
      for (let c = 1; c < columns; c++) {
        const share = (c === columns - 1 ? 0.5 : 1) * (r === 0 || r === rows - 1 ? 0.5 : 1);
        this.w[r * columns + c] = 1 / (mass * share);
      }
    }
  }

  /** Height of the solid below (x, z), without the contact offset. */
  ground(x: number, z: number): number {
    const h = this.support.heightAt(x, z);
    return h > this.deskHeight ? h : this.deskHeight;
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
      handIndex[0] = Math.round(v * (rows - 1)) * columns + Math.max(1, Math.round(u * (columns - 1)));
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
        slopeX[i] = (this.ground(xi + e, zi) - this.ground(xi - e, zi)) / (2 * e);
        slopeZ[i] = (this.ground(xi, zi + e) - this.ground(xi, zi - e)) / (2 * e);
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

  private dampAxis(v: Float64Array, a: number, i: number, b: number, k: number, free: number): void {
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
    this.substepIndex++;
    this.solveBending();
    this.solveHand();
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

  private solveBending(): void {
    const { columns, rows, dx, dz, material, x, y, z, w } = this;
    const h2 = H * H;
    const forward = (this.substepIndex & 1) === 0;

    // The glued hinge: a virtual point below the spine makes the leaf want to leave it upright.
    // The hinge is weak, so gravity and the hand decide the angle and the leaf curves away smoothly.
    const hinge = (dx * dx) / (material.gutter * dz * h2);
    for (let r = 0; r < rows; r++) {
      const i = r * columns + 1;
      const s = -w[i]! / (w[i]! + hinge);
      x[i] = x[i]! + s * (x[i]! - x[i - 1]!);
      y[i] = y[i]! + s * (y[i]! - y[i - 1]! - dx);
      z[i] = z[i]! + s * (z[i]! - z[i - 1]!);
    }

    const across = (dx * dx * dx) / (material.bendAcross * dz * h2);
    const along = (dz * dz * dz) / (material.bendAlong * dx * h2);
    const twist = (dx * dz) / (2 * Math.sqrt(material.bendAcross * material.bendAlong) * h2);
    for (let q = 0; q < rows; q++) {
      const r = forward ? q : rows - 1 - q;
      const row = r * columns;
      const alpha = r === 0 || r === rows - 1 ? 2 * across : across;
      for (let c = 1; c < columns - 1; c++) this.bend(row + c, 1, alpha);
      if (r > 0 && r < rows - 1) {
        for (let c = 1; c < columns; c++) {
          this.bend(row + c, columns, c === columns - 1 ? 2 * along : along);
        }
      }
      if (r === rows - 1) continue;
      for (let c = 0; c < columns - 1; c++) {
        const i = row + c;
        const j = i + 1;
        const k = i + columns;
        const l = k + 1;
        const wi = w[i]!;
        const wj = w[j]!;
        const wk = w[k]!;
        const wl = w[l]!;
        const s = -1 / (wi + wj + wk + wl + twist);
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

  private bend(i: number, stride: number, alpha: number): void {
    const { x, y, z, w } = this;
    const a = i - stride;
    const b = i + stride;
    const wa = w[a]!;
    const wi = w[i]!;
    const wb = w[b]!;
    const s = -1 / (wa + 4 * wi + wb + alpha);
    const ex = s * (x[a]! - 2 * x[i]! + x[b]!);
    const ey = s * (y[a]! - 2 * y[i]! + y[b]!);
    const ez = s * (z[a]! - 2 * z[i]! + z[b]!);
    x[a] = x[a]! + wa * ex;
    y[a] = y[a]! + wa * ey;
    z[a] = z[a]! + wa * ez;
    x[i] = x[i]! - 2 * wi * ex;
    y[i] = y[i]! - 2 * wi * ey;
    z[i] = z[i]! - 2 * wi * ez;
    x[b] = x[b]! + wb * ex;
    y[b] = y[b]! + wb * ey;
    z[b] = z[b]! + wb * ez;
  }

  private solveMembrane(): void {
    const { columns, rows, dx, dz } = this;
    const forward = (this.substepIndex & 1) === 0;
    for (let q = 0; q < rows; q++) {
      const r = forward ? q : rows - 1 - q;
      const row = r * columns;
      for (let c = 0; c < columns - 1; c++) this.edge(row + c, row + c + 1, dx);
      if (r === rows - 1) continue;
      for (let c = 1; c < columns; c++) this.edge(row + c, row + c + columns, dz);
      for (let c = 0; c < columns - 1; c++) this.shear(row + c);
    }
  }

  private edge(i: number, j: number, rest: number): void {
    const { x, y, z, w } = this;
    const ex = x[j]! - x[i]!;
    const ey = y[j]! - y[i]!;
    const ez = z[j]! - z[i]!;
    const length = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const wi = w[i]!;
    const wj = w[j]!;
    let s = (length - rest) / (length * (wi + wj));
    if (s < 0) s *= COMPRESSION_STIFFNESS;
    x[i] = x[i]! + wi * s * ex;
    y[i] = y[i]! + wi * s * ey;
    z[i] = z[i]! + wi * s * ez;
    x[j] = x[j]! - wj * s * ex;
    y[j] = y[j]! - wj * s * ey;
    z[j] = z[j]! - wj * s * ez;
  }

  /**
   * Keeps a cell's two diagonals equally long. Fixing each diagonal instead would, together with the
   * edges, make every cell a rigid plane that can only fold along grid lines.
   */
  private shear(i: number): void {
    const { x, y, z, w, columns } = this;
    const j = i + 1;
    const k = i + columns;
    const l = k + 1;
    const ax = x[l]! - x[i]!;
    const ay = y[l]! - y[i]!;
    const az = z[l]! - z[i]!;
    const bx = x[k]! - x[j]!;
    const by = y[k]! - y[j]!;
    const bz = z[k]! - z[j]!;
    const a = Math.sqrt(ax * ax + ay * ay + az * az);
    const b = Math.sqrt(bx * bx + by * by + bz * bz);
    const wi = w[i]!;
    const wj = w[j]!;
    const wk = w[k]!;
    const wl = w[l]!;
    const s = (SHEAR_STIFFNESS * (a - b)) / (wi + wj + wk + wl);
    const sa = s / a;
    const sb = s / b;
    x[i] = x[i]! + wi * sa * ax;
    y[i] = y[i]! + wi * sa * ay;
    z[i] = z[i]! + wi * sa * az;
    x[l] = x[l]! - wl * sa * ax;
    y[l] = y[l]! - wl * sa * ay;
    z[l] = z[l]! - wl * sa * az;
    x[j] = x[j]! - wj * sb * bx;
    y[j] = y[j]! - wj * sb * by;
    z[j] = z[j]! - wj * sb * bz;
    x[k] = x[k]! + wk * sb * bx;
    y[k] = y[k]! + wk * sb * by;
    z[k] = z[k]! + wk * sb * bz;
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
