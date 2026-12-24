import type { PaperSheet } from './sheet.ts';
import { MAX_FRAME } from './sheet.ts';
import type { SheetSolver } from './solver.ts';
import { TICK } from './solver.ts';

/** Clearance kept between neighbouring sheets, cm: enough that their render meshes do not touch. */
const GAP = 0.03;
/** Crossings deeper than this are taken to be separate parts of curled sheets, not contact, cm. */
const DEEPEST = 1.2;
/** Largest correction per substep, cm, so that sheets found entangled part without a jolt. */
const LARGEST_PUSH = 0.05;
/** A sleeping sheet wakes when a neighbour intrudes on it by more than this, cm. */
const WAKE_DEPTH = 0.06;

/**
 * Sheets that may move at the same time, in leaf order, kept from passing through one another.
 * Step the group instead of its members.
 *
 * Leaves of a book never change order: each lies above the next on the right and below it on the
 * left, which is to say always on its recto side. So contact needs no search for crossings, only a
 * signed distance between neighbours, and even sheets that were pushed through each other part again
 * in the right direction.
 */
export class SheetGroup {
  /** Leaf order. Change it through `insert` and `remove`. */
  readonly sheets: PaperSheet[] = [];
  private readonly pairs: SheetPair[] = [];
  private accumulator = 0;

  constructor(sheets: readonly PaperSheet[] = []) {
    this.sheets.push(...sheets);
    this.rebuild();
  }

  get atRest(): boolean {
    for (const sheet of this.sheets) if (!sheet.atRest) return false;
    return true;
  }

  /** Adds a sheet at a place in leaf order; by default after all others. */
  insert(sheet: PaperSheet, index = this.sheets.length): void {
    this.sheets.splice(index, 0, sheet);
    this.rebuild();
  }

  remove(sheet: PaperSheet): void {
    const index = this.sheets.indexOf(sheet);
    if (index < 0) return;
    this.sheets.splice(index, 1);
    this.rebuild();
  }

  step(dt: number): void {
    const { sheets, pairs } = this;
    let moving = false;
    for (const sheet of sheets) moving = sheet.beginFrame() || moving;
    if (!moving) return;
    this.accumulator += Math.min(Math.max(dt, 0), MAX_FRAME);
    while (this.accumulator >= TICK) {
      this.accumulator -= TICK;
      for (const pair of pairs) pair.rouse();
      for (const sheet of sheets) if (!sheet.atRest) sheet.beginTick();
      for (const pair of pairs) pair.beginTick();
      // Coarser sheets take fewer substeps, spread evenly among those of the finest.
      let rounds = 0;
      for (const sheet of sheets) rounds = Math.max(rounds, sheet.solver.substeps);
      for (let s = 0; s < rounds; s++) {
        for (const sheet of sheets) if (takesPart(sheet, s, rounds)) sheet.solver.advance();
        for (const pair of pairs) pair.separate(s % 2 === 0);
        for (const sheet of sheets)
          if (takesPart(sheet, s, rounds)) sheet.solver.updateVelocities();
      }
      for (const sheet of sheets) if (!sheet.atRest) sheet.endTick();
    }
    for (const sheet of sheets) sheet.writeOutput(this.accumulator / TICK);
  }

  private rebuild(): void {
    const { sheets, pairs } = this;
    const old = pairs.splice(0);
    for (let i = 0; i + 1 < sheets.length; i++) {
      const first = sheets[i]!;
      const second = sheets[i + 1]!;
      pairs.push(
        old.find((pair) => pair.first === first && pair.second === second) ??
          new SheetPair(first, second),
      );
    }
  }
}

/** Contact between two successive leaves; `first` stays on the recto side of `second`. */
class SheetPair {
  readonly first: PaperSheet;
  readonly second: PaperSheet;
  /** For each point of one sheet, the closest point of the other. */
  private readonly onSecond: Int32Array;
  private readonly onFirst: Int32Array;
  private active = false;
  private disturbed = false;

  constructor(first: PaperSheet, second: PaperSheet) {
    this.first = first;
    this.second = second;
    this.onSecond = counterparts(first.solver, second.solver);
    this.onFirst = counterparts(second.solver, first.solver);
  }

  /** Wakes a sleeper that was disturbed. Between ticks, because a sheet needs a tick's preparation. */
  rouse(): void {
    if (!this.disturbed) return;
    this.disturbed = false;
    if (this.first.atRest) this.first.wake();
    if (this.second.atRest) this.second.wake();
  }

  beginTick(): void {
    this.active = !(this.first.atRest && this.second.atRest);
    if (!this.active) return;
    follow(this.first.solver, this.second.solver, this.onSecond);
    follow(this.second.solver, this.first.solver, this.onFirst);
  }

  /** Alternates between points of one sheet against the surface of the other and the reverse. */
  separate(forward: boolean): void {
    if (!this.active) return;
    const { first, second } = this;
    if (forward) this.push(first, second, this.onSecond, 1);
    else this.push(second, first, this.onFirst, -1);
  }

  /** Pushes points of `sheet` to the side of `other` given by `sign` along its recto normals. */
  private push(sheet: PaperSheet, other: PaperSheet, nearest: Int32Array, sign: 1 | -1): void {
    const a = sheet.solver;
    const b = other.solver;
    const { columns, count, dx: spacing } = a;
    // Around the bend at the gutter, where the binding keeps order, the chords of two grids differ.
    const skipped = Math.max(1, (1.5 * Math.max(a.dx, b.dx)) / spacing);
    const reach = 1.5 * Math.max(b.dx, b.dz);
    const moveA = sheet.atRest ? 0 : 1;
    const moveB = other.atRest ? 0 : 1;
    let deepest = 0;
    for (let i = 0; i < count; i++) {
      if (i % columns <= skipped) continue;
      const k = nearest[i]!;
      const nx = sign * b.nx[k]!;
      const ny = sign * b.ny[k]!;
      const nz = sign * b.nz[k]!;
      const dx = a.x[i]! - b.x[k]!;
      const dy = a.y[i]! - b.y[k]!;
      const dz = a.z[i]! - b.z[k]!;
      const height = dx * nx + dy * ny + dz * nz;
      if (height >= GAP || height < -DEEPEST) continue;
      if (dx * dx + dy * dy + dz * dz - height * height > reach * reach) continue;
      const depth = GAP - height;
      if (depth > deepest) deepest = depth;
      // Whichever sheet lies on top gives way, since the other may have the stack beneath it.
      const share = moveA === 0 ? 0 : moveB === 0 ? 1 : 0.5 + 0.4 * ny;
      const push = Math.min(depth, LARGEST_PUSH);
      const pa = push * share;
      a.x[i] = a.x[i]! + pa * nx;
      a.y[i] = a.y[i]! + pa * ny;
      a.z[i] = a.z[i]! + pa * nz;
      if (b.w[k] === 0) continue;
      const pb = push * (1 - share) * moveB;
      b.x[k] = b.x[k]! - pb * nx;
      b.y[k] = b.y[k]! - pb * ny;
      b.z[k] = b.z[k]! - pb * nz;
    }
    if (deepest > WAKE_DEPTH) this.disturbed = true;
  }
}

function takesPart(sheet: PaperSheet, round: number, rounds: number): boolean {
  const { substeps } = sheet.solver;
  return (
    !sheet.atRest &&
    Math.floor(((round + 1) * substeps) / rounds) > Math.floor((round * substeps) / rounds)
  );
}

/** For each point of `a`, the point at the same place on the page `b`. */
function counterparts(a: SheetSolver, b: SheetSolver): Int32Array {
  return Int32Array.from({ length: a.count }, (_, i) => {
    const u = (i % a.columns) / (a.columns - 1);
    const v = Math.floor(i / a.columns) / (a.rows - 1);
    return Math.round(v * (b.rows - 1)) * b.columns + Math.round(u * (b.columns - 1));
  });
}

/** Lets the closest points creep along the grid of `b` as the sheets slide past each other. */
function follow(a: SheetSolver, b: SheetSolver, nearest: Int32Array): void {
  const { x, y, z, columns, count } = b;
  for (let i = 0; i < a.count; i++) {
    const px = a.x[i]!;
    const py = a.y[i]!;
    const pz = a.z[i]!;
    let k = nearest[i]!;
    let best = distance2(x[k]! - px, y[k]! - py, z[k]! - pz);
    for (let hop = 0; hop < 3; hop++) {
      const from = k;
      const c = from % columns;
      for (let side = 0; side < 4; side++) {
        const vertical = side >= 2;
        const candidate = from + (vertical ? columns : 1) * (side % 2 === 0 ? -1 : 1);
        if (
          vertical ? candidate < 0 || candidate >= count : side === 0 ? c === 0 : c === columns - 1
        )
          continue;
        const d = distance2(x[candidate]! - px, y[candidate]! - py, z[candidate]! - pz);
        if (d < best) {
          best = d;
          k = candidate;
        }
      }
      if (k === from) break;
    }
    nearest[i] = k;
  }
}

function distance2(x: number, y: number, z: number): number {
  return x * x + y * y + z * z;
}
