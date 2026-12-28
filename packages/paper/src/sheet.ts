import { FEEL } from './feel.ts';
import { GRAVITY, SheetSolver, TICK } from './solver.ts';
import type {
  PaperMaterial,
  PaperSheetOptions,
  Side,
  SupportSurface,
  TurnOptions,
} from './types.ts';

/** Book paper of 100 gsm with its grain running head to foot, as in any properly made book. */
export const PAPER_100GSM: Readonly<PaperMaterial> = {
  density: 0.01,
  bendAcross: 4500,
  bendAlong: 9000,
  gutter: 40,
  nearBinding: 0.12,
  friction: 0.15,
  damping: 40,
  airDrag: 1,
};

/**
 * Longest frame simulated in full, seconds. After a longer one the paper falls behind the clock
 * instead of catching up, so slow frames cannot snowball.
 */
export const MAX_FRAME = 1 / 15;
/** Top speed of the fingertips, cm/s. */
const HAND_SPEED = 420;
/** Paper cannot be folded tighter than this by the hand alone, cm. */
const TIGHTEST_CURL = 1.5;
const TAUTNESS = 2.2;
/**
 * Least distance of an anchor that counts, cm. Drawn towards the middle, a corner tightens the paper next to its
 * own end of the spine, which would have to leave the binding askew; it folds over instead.
 */
const NEAREST_ANCHOR = 4;
/** A page falling this near its stack, rad, still keeps this speed, rad/s, so that it does arrive. */
const ARRIVAL = 0.12;
/** The air caught under a landing page brakes it within this time, s. */
const BRAKING = 0.05;
/** A hand near the spine does not whip the rest of the page round faster than this, rad/s. */
const FASTEST_SPIN = 18;
/** Share of its speed that a falling page regains in each tick from whatever holds it up. */
const RESOLVE = 0.9;
/** Speeds of the hand, rad/s, between which a page thrown is no faster than one let go, and at its fastest. */
const GENTLE_THROW = 3;
const HARD_THROW = 12;
const FASTEST_THROW = 2.2;
/** The edge of a leaf on a coil follows its direction within about this time, s. */
const PIVOTING = 0.02;
/** Number of smooth ways to move that `smoothModes` returns. */
const SMOOTH = 9;
/** A released page heads for where the hand would have been this much later, seconds. */
const FLICK_REACH = 0.12;
/** A sheet slower than this (cm/s) for this long (s) is at rest. */
const REST_SPEED = 0.6;
const REST_TIME = 0.15;
/** Once it lies flat, the last tremors are cut off sooner: allowed speed (cm/s) after a time (s). */
const LANDED_SPEED = 8;
const LANDED_TIME = 0.35;

/**
 * One leaf of a bound book, dragged by a hand and falling through air onto a support.
 *
 * All coordinates are book-local centimetres. Memory is allocated at construction only.
 */
export class PaperSheet {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  /** xyz triples, row-major; column 0 is the bound edge, row 0 the head. Rewritten by `step`. */
  readonly positions: Float32Array;
  /** Unit normals on the recto side: up while the leaf lies on the right, down on the left. */
  readonly normals: Float32Array;
  /** @internal */
  readonly solver: SheetSolver;

  private readonly previous: Float64Array;
  private accumulator = 0;
  private resting = true;
  private quietTime = 0;
  private landedTime = 0;
  private stale = true;
  private readonly restHeights = new Float64Array(12);

  private readonly pivot: PaperSheetOptions['pivot'];
  /** Direction in which a leaf leaves its coil, rad from +x, a little smoothed. */
  private bearing = 0;
  private readonly bound = { x: 0, y: 0 };
  /** Where the hand has been asked to go, which may be further than the paper reaches at the moment. */
  private readonly wanted = { x: 0, y: 0, z: 0 };

  private placed = false;
  private held = false;
  private holdU = 1;
  private holdV = 0.5;
  private readonly amounts = new Float64Array(SMOOTH);
  private readonly goal = new Float64Array(3);
  private readonly handVelocity = new Float64Array(3);
  private readonly turn = {
    active: false,
    time: 0,
    duration: 1,
    lift: 1,
    fromAngle: 0,
    toAngle: 0,
    fromRadius: 0,
    z: 0,
  };

  /**
   * Furthest that the hand of `turnTo` may take the sheet for now, as a share of the way to the side it is
   * heading for. It waits there, for whatever is in front to get out of its way.
   */
  leash = Infinity;
  private static warming: Generator<void> | undefined;
  /**
   * Haste of the fall, as a multiple of the usual speed. Taking hold of the sheet makes it 1 again.
   */
  pace = 1;
  /** Thrown or turned, and not to change its mind on the way. */
  private committed = false;
  /** Speed at which a free page turns towards the side it is heading for, rad/s. */
  private fallRate = NaN;
  private readonly modes: Float64Array[];
  private heading: Side = 'right';
  private _progress = 0;
  private progressRate = 0;

  /**
   * Runs the simulation unseen for a moment, 0.2 to 0.3 s in all, so that the engine has compiled it before
   * the first page is turned. Call it while loading, or repeatedly with a time in ms to spend on it; true
   * when nothing is left to do.
   */
  static warmUp(budget = Infinity): boolean {
    const until = performance.now() + budget;
    PaperSheet.warming ??= PaperSheet.practise();
    do {
      if (PaperSheet.warming.next().done) return true;
    } while (performance.now() < until);
    return false;
  }

  private static *practise(): Generator<void> {
    for (const [columns, rows] of [
      [21, 29],
      [13, 17],
    ] as const) {
      const sheet = new PaperSheet({ width: 14, height: 21, columns, rows });
      sheet.turnTo('left');
      for (let frame = 0; frame < 40; frame++) {
        sheet.step(1 / 60);
        yield;
      }
    }
  }

  constructor(options: PaperSheetOptions) {
    this.width = options.width;
    this.height = options.height;
    this.columns = options.columns ?? 21;
    this.rows = options.rows ?? 29;
    this.solver = new SheetSolver(
      this.columns,
      this.rows,
      options.width,
      options.height,
      { ...PAPER_100GSM, ...options.material },
      options.support ?? { heightAt: () => -Infinity },
      options.spine ?? { x: 0, y: 0 },
      options.deskHeight ?? 0,
      options.contactOffset ?? 0.01,
    );
    this.positions = new Float32Array(this.solver.count * 3);
    this.normals = new Float32Array(this.solver.count * 3);
    this.previous = new Float64Array(this.solver.count * 3);
    this.pivot = options.pivot;
    this.modes = smoothModes(this.columns, this.rows);
    this.reset(options.side ?? 'right');
  }

  /** True while a hand, the pointer's or that of `turnTo`, holds the sheet. */
  get grabbed(): boolean {
    return this.held || this.turn.active;
  }

  /** True once the sheet has settled. It stays still, at no cost, until something disturbs it. */
  get atRest(): boolean {
    return this.resting;
  }

  /** The stack the sheet lies on, or would fall to if let go now. */
  get side(): Side {
    return this.heading;
  }

  /** How far the leaf has turned: 0 lying on the right, 1 lying on the left. */
  get progress(): number {
    return this._progress;
  }

  /** Takes hold of the sheet at u (0 spine, 1 fore-edge) and v (0 head, 1 foot). */
  grab(u: number, v: number): void {
    this.turn.active = false;
    this.takeHold(u, v);
    this.held = true;
  }

  /**
   * Moves the hand. Any point may be asked for; the page goes as near to it as unstretched paper
   * can, without passing through what lies below.
   */
  dragTo(x: number, y: number, z: number): void {
    if (!this.held) return;
    Object.assign(this.wanted, { x, y, z });
    this.setGoal(x, y, z);
    this.wake();
  }

  /** Lets go. The sheet keeps its velocity, so a flick carries it over. */
  release(): void {
    this.part(FEEL.unbending);
  }

  private part(unbending: number): void {
    if (!this.held) return;
    this.held = false;
    this.fallRate = NaN;
    this.solver.part(unbending);
    this.wake();
  }

  /** Lets go with a flick: the sheet flies to `side`, the sooner the faster the hand was. */
  toss(side: Side): void {
    if (!this.held) return;
    const spin = Math.abs(this.handSpin());
    const force = Math.min(Math.max((spin - GENTLE_THROW) / (HARD_THROW - GENTLE_THROW), 0), 1);
    // It has less time to unbend in before it lands.
    this.part(FEEL.unbending * (1 - force));
    this.pace = 1 + (FASTEST_THROW - 1) * force;
    this.heading = side;
    this.committed = true;
  }

  /**
   * A natural height for the hand above (x, z) while it carries the held point across: an arch over
   * the spine. A pointer gives two coordinates; this supplies the third.
   */
  comfortableHeight(x: number, z: number): number {
    const { solver } = this;
    const reach = this.holdU * this.width;
    const across = Math.min(Math.abs(x - solver.spineX) / reach, 1);
    const arch = 0.72 * reach * Math.sqrt(1 - across * across);
    return Math.max(solver.spineY + arch, solver.ground(x, z) + solver.contactOffset);
  }

  /** Turns the leaf as a reader would, lifting it by the outer corner and letting it fall. */
  turnTo(side: Side, options: TurnOptions = {}): void {
    if (this.heading === side && !this.held && !this.turn.active) return;
    const v = options.v ?? 0.86;
    this.held = false;
    this.takeHold(0.96, v);
    const { solver, turn } = this;
    const rx = solver.handX - solver.spineX;
    const ry = solver.handY - solver.spineY;
    turn.active = true;
    turn.time = 0;
    turn.duration = options.duration ?? 0.55;
    turn.lift = options.lift ?? 1;
    // A page may lie lower than the spine; its angle then is just beyond that of a level one.
    turn.fromAngle = Math.atan2(ry, rx);
    if (turn.fromAngle < -Math.PI / 2) turn.fromAngle += 2 * Math.PI;
    const until = options.until ?? 0.64;
    turn.toAngle = Math.PI * (side === 'left' ? until : 1 - until);
    this.pace = options.pace ?? 1;
    turn.fromRadius = Math.hypot(rx, ry);
    turn.z = solver.handZ - solver.handShift;
    this.heading = side;
    this.committed = true;
  }

  /** Adds momentum around the point (u, v), in g·cm/s. A page weighs about 3 g. */
  applyImpulse(u: number, v: number, ix: number, iy: number, iz: number): void {
    const { solver, columns, rows } = this;
    const radius = 3;
    let total = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 0; r < rows; r++) {
        for (let c = 1; c < columns; c++) {
          const a = c * solver.dx - u * this.width;
          const b = r * solver.dz - v * this.height;
          const weight = Math.exp(-(a * a + b * b) / (radius * radius));
          const i = r * columns + c;
          if (pass === 0) {
            total += weight / solver.w[i]!;
          } else {
            solver.vx[i] = solver.vx[i]! + (ix * weight) / total;
            solver.vy[i] = solver.vy[i]! + (iy * weight) / total;
            solver.vz[i] = solver.vz[i]! + (iz * weight) / total;
          }
        }
      }
    }
    this.wake();
  }

  /** Replaces the support. A resting sheet wakes only if the ground under it has moved. */
  setSupport(surface: SupportSurface): void {
    this.solver.support = surface;
  }

  /** Moves the bound edge, for instance as the stacks grow and shrink. */
  setSpine(x: number, y: number): void {
    const { solver } = this;
    if (x === solver.spineX && y === solver.spineY) return;
    this.moveSpine(x, y);
    this.wake();
  }

  private moveSpine(x: number, y: number): void {
    const { solver, columns, rows } = this;
    solver.spineX = x;
    solver.spineY = y;
    for (let r = 0; r < rows; r++) {
      solver.x[r * columns] = x;
      solver.y[r * columns] = y;
    }
  }

  /**
   * Puts the sheet where it is told, point by point, for something stiff that others must not pass through.
   * It takes no part in the simulation until it is `reset`.
   */
  place(at: (u: number, v: number, out: { x: number; y: number; z: number }) => void): void {
    const { solver, columns, rows } = this;
    this.placed = this.resting = true;
    const point = { x: 0, y: 0, z: 0 };
    for (let r = 0, i = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++, i++) {
        at(c / (columns - 1), r / (rows - 1), point);
        solver.x[i] = point.x;
        solver.y[i] = point.y;
        solver.z[i] = point.z;
      }
    }
    this.stale = true;
    this.writeOutput(1);
  }

  /** Lays the sheet flat on one side, at rest. */
  reset(side: Side): void {
    const { solver, columns, rows } = this;
    const direction = side === 'right' ? 1 : -1;
    this.placed = false;
    this.held = false;
    this.turn.active = false;
    this.committed = false;
    this.pace = 1;
    this.leash = Infinity;
    solver.letGo();
    solver.still();
    for (let r = 0; r < rows; r++) {
      const o = r * columns;
      const z = r * solver.dz - this.height / 2;
      solver.drape(
        direction,
        z,
        solver.x.subarray(o, o + columns),
        solver.y.subarray(o, o + columns),
      );
      solver.z.fill(z, o, o + columns);
    }
    solver.learnSupport();
    this.bearing = this.strike();
    this.heading = side;
    this._progress = side === 'right' ? 0 : 1;
    this.progressRate = 0;
    this.accumulator = 0;
    this.rememberTick();
    this.fallAsleep();
    this.stale = true;
    this.writeOutput(1);
  }

  /** Advances by `dt` seconds of any length; internally the time step is fixed. */
  step(dt: number): void {
    if (!this.beginFrame()) return;
    this.accumulator += Math.min(Math.max(dt, 0), MAX_FRAME);
    while (this.accumulator >= TICK) {
      this.accumulator -= TICK;
      this.beginTick();
      for (let s = 0; s < this.solver.substeps; s++) {
        this.solver.advance();
        this.solver.updateVelocities();
      }
      this.endTick();
    }
    this.writeOutput(this.accumulator / TICK);
  }

  /** @internal Returns whether there is anything to simulate. */
  beginFrame(): boolean {
    if (this.placed) return false;
    if (this.resting && this.groundMoved()) this.wake();
    if (this.resting) return false;
    this.solver.learnSupport();
    return true;
  }

  /** @internal */
  beginTick(): void {
    this.rememberTick();
    this.swing();
    this.solver.setTurned(this._progress);
    this.moveHand();
    this.solver.stiffen(FEEL.stiffness);
    // A page in the hand should not seem to stick to the stack.
    this.solver.clinging = !this.grabbed;
    const spin = this.held ? this.handSpin() : this.pageSpin();
    if (this.held) {
      this.steady(FEEL.heldDamping, spin);
    } else if (!this.grabbed) {
      this.steady(FEEL.fallDamping, spin);
      this.float(spin);
    }
    this.solver.beginTick(spin);
  }

  /** @internal */
  endTick(): void {
    const before = this._progress;
    this._progress = this.measureProgress();
    this.progressRate += 0.3 * ((this._progress - before) / TICK - this.progressRate);
    this.updateHeading();
    this.stale = true;

    const speed = this.grabbed ? Infinity : this.maxSpeed();
    this.quietTime = speed < REST_SPEED ? this.quietTime + TICK : 0;
    const landed = speed < LANDED_SPEED && Math.min(this._progress, 1 - this._progress) < 0.02;
    this.landedTime = landed ? this.landedTime + TICK : 0;
    if (this.quietTime > REST_TIME || this.landedTime > LANDED_TIME) this.fallAsleep();
  }

  /** @internal */
  wake(): void {
    if (this.placed) return;
    this.resting = false;
    this.quietTime = 0;
    this.landedTime = 0;
  }

  /** @internal Blends the last two ticks, so that motion is smooth at any frame rate. */
  writeOutput(blend: number): void {
    if (!this.stale && this.resting) return;
    const { solver, positions, normals, previous } = this;
    const { count, x, y, z, nx, ny, nz } = solver;
    solver.computeNormals();
    const t = this.resting ? 1 : blend;
    for (let i = 0, k = 0; i < count; i++, k += 3) {
      const ax = previous[k]!;
      const ay = previous[k + 1]!;
      const az = previous[k + 2]!;
      positions[k] = ax + (x[i]! - ax) * t;
      positions[k + 1] = ay + (y[i]! - ay) * t;
      positions[k + 2] = az + (z[i]! - az) * t;
      normals[k] = nx[i]!;
      normals[k + 1] = ny[i]!;
      normals[k + 2] = nz[i]!;
    }
    this.stale = false;
  }

  private rememberTick(): void {
    const { previous, solver } = this;
    const { count, x, y, z } = solver;
    for (let i = 0, k = 0; i < count; i++, k += 3) {
      previous[k] = x[i]!;
      previous[k + 1] = y[i]!;
      previous[k + 2] = z[i]!;
    }
  }

  private takeHold(u: number, v: number): void {
    this.holdU = Math.min(Math.max(u, 0.08), 1);
    this.holdV = Math.min(Math.max(v, 0), 1);
    const { solver, goal } = this;
    solver.hold(this.holdU, this.holdV);
    this.handVelocity.fill(0);
    this.committed = false;
    this.pace = 1;
    goal[0] = solver.handX;
    goal[1] = solver.handY;
    goal[2] = solver.handZ;
    Object.assign(this.wanted, { x: goal[0], y: goal[1], z: goal[2] - solver.handShift });
    this.wake();
  }

  /** Mean direction of the first strip of the leaf. */
  private strike(): number {
    const { solver, columns, rows } = this;
    let x = 0;
    let y = 0;
    for (let i = 0; i < rows * columns; i += columns) {
      x += solver.x[i + 1]! - solver.x[i]!;
      y += solver.y[i + 1]! - solver.y[i]!;
    }
    const angle = Math.atan2(y, x);
    return angle < -Math.PI / 2 ? angle + 2 * Math.PI : angle;
  }

  /** Moves the bound edge along with the leaf round the coil. */
  private swing(): void {
    if (!this.pivot) return;
    this.bearing += (this.strike() - this.bearing) * (1 - Math.exp(-TICK / PIVOTING));
    this.pivot(this.bearing, this.bound);
    this.moveSpine(this.bound.x, this.bound.y);
    // The hand is where it is, though its distance from the edge is another now.
    if (this.held) this.setGoal(this.wanted.x, this.wanted.y, this.wanted.z);
  }

  private setGoal(x: number, y: number, z: number): void {
    const { solver, goal } = this;
    const reach = this.holdU * this.width * 0.98;
    const anchorZ = (this.holdV - 0.5) * this.height;

    // Paper dragged back over itself rises in a loop instead of creasing.
    const slack = Math.max(0, reach - Math.hypot(x - solver.spineX, z - anchorZ));
    const loop = Math.min(slack / (Math.PI * TIGHTEST_CURL), 1);
    const floor = solver.ground(x, z) + solver.contactOffset;
    const raised = floor + 2 * TIGHTEST_CURL * loop * (2 - loop);
    if (!(y > raised)) y = raised;

    // The bound edge is a whole line of anchors. A hold that slides by ζ along the spine is limited by
    // its far end, at distance `far` from the anchor: ρ² + ζ² + 2·ζ·far ≤ reach², with ρ the distance
    // from the spine. At that limit the page would hang from one point; TAUTNESS keeps well clear.
    // In terms of ρ and ζ + b this is a circle, on which the nearest point is easily found.
    const dx = x - solver.spineX;
    const dy = y - solver.spineY;
    const dz = z - anchorZ;
    const far = Math.max(
      this.height / 2 + Math.abs(anchorZ) * (dz * anchorZ > 0 ? 1 : -1),
      NEAREST_ANCHOR,
    );
    const b = far * TAUTNESS;
    let kept = 1;
    let slide = Math.abs(dz);
    // Drawn over the shoulder of a stack, the paper has further to go than as the crow flies.
    for (let pass = 0; pass < 2; pass++) {
      const radius = Math.hypot(dx, dy) * kept;
      if (radius < 1e-6) break;
      const detour = solver.detour(dx * kept, dy * kept);
      const around = radius + detour;
      const distance = Math.hypot(around, slide + b);
      const shrink = Math.min(Math.sqrt(b * b + reach * reach) / distance, 1);
      const slid = (slide + b) * shrink - b;
      const allowed = slid > 0 ? around * shrink : Math.min(reach, around);
      slide = Math.max(slid, 0);
      kept *= Math.max(allowed - detour, 0) / radius;
    }
    goal[0] = solver.spineX + dx * kept;
    goal[1] = solver.spineY + dy * kept;
    goal[2] = anchorZ + Math.sign(dz) * slide + solver.handShift;
  }

  private moveHand(): void {
    const { solver, goal, turn } = this;
    if (turn.active) {
      if (this.handProgress() < this.leash) turn.time += TICK;
      const s = Math.min(turn.time / turn.duration, 1);
      // Accelerates out of rest and is still moving when it lets go.
      const eased = s * s * (2.2 - 1.2 * s);
      const angle = turn.fromAngle + (turn.toAngle - turn.fromAngle) * eased;
      const radius = turn.fromRadius * (1 - 0.16 * Math.sin(Math.PI * eased));
      this.setGoal(
        solver.spineX + radius * Math.cos(angle),
        solver.spineY + radius * Math.sin(angle) * turn.lift,
        turn.z * (1 - 0.12 * Math.sin(Math.PI * eased)),
      );
      if (s === 1) {
        turn.active = false;
        this.fallRate = NaN;
        solver.letGo();
        return;
      }
    }
    if (!this.grabbed) return;
    // A critically damped spring draws the fingertips to the goal, so they never start with a jerk.
    const { handVelocity } = this;
    const ax = goal[0]! - solver.handX;
    const ay = goal[1]! - solver.handY;
    const az = goal[2]! - solver.handZ;
    const pace = Math.hypot(handVelocity[0]!, handVelocity[1]!, handVelocity[2]!);
    const response =
      FEEL.calmResponse +
      (FEEL.briskResponse - FEEL.calmResponse) * Math.min(pace / FEEL.briskSpeed, 1);
    const k = response * TICK;
    const damp = 1 / (1 + 2 * k + k * k);
    const pull = k * response * damp;
    let vx = handVelocity[0]! * damp + ax * pull;
    let vy = handVelocity[1]! * damp + ay * pull;
    let vz = handVelocity[2]! * damp + az * pull;
    const speed = Math.hypot(vx, vy, vz);
    if (speed > HAND_SPEED) {
      const s = HAND_SPEED / speed;
      vx *= s;
      vy *= s;
      vz *= s;
    }
    handVelocity[0] = vx;
    handVelocity[1] = vy;
    handVelocity[2] = vz;
    solver.handX += vx * TICK;
    solver.handY += vy * TICK;
    solver.handZ += vz * TICK;
  }

  /**
   * Calms whatever motion is not part of the page's turning about the spine at `spin` rad/s: smooth
   * swaying of the sheet as a whole at `rate` (1/s), and the rest, waves and ripples, faster still.
   */
  private steady(rate: number, spin: number): void {
    const { solver, columns, modes } = this;
    const { count, x, y, vx, vy, vz } = solver;
    for (let i = 0; i < count; i++) {
      if (i % columns === 0) continue;
      vx[i] = vx[i]! + spin * (y[i]! - solver.spineY);
      vy[i] = vy[i]! - spin * (x[i]! - solver.spineX);
    }
    const sway = Math.exp(-rate * TICK);
    const ripple = Math.exp(-Math.max(rate, FEEL.rippleDamping) * TICK);
    for (const v of [vx, vy, vz]) {
      const { amounts } = this;
      for (let m = 0; m < modes.length; m++) {
        const mode = modes[m]!;
        let sum = 0;
        for (let i = 0; i < count; i++) sum += mode[i]! * v[i]!;
        amounts[m] = sum * (sway - ripple);
      }
      for (let i = 0; i < count; i++) v[i] = v[i]! * ripple;
      for (let m = 0; m < modes.length; m++) {
        const mode = modes[m]!;
        const amount = amounts[m]!;
        for (let i = 0; i < count; i++) v[i] = v[i]! + amount * mode[i]!;
      }
    }
    for (let i = 0; i < count; i++) {
      if (i % columns === 0) continue;
      vx[i] = vx[i]! - spin * (y[i]! - solver.spineY);
      vy[i] = vy[i]! + spin * (x[i]! - solver.spineX);
    }
  }

  /** How far the hand has come on its way to the side the sheet is heading for, 0..1. */
  private handProgress(): number {
    const { solver } = this;
    const x = solver.handX - solver.spineX;
    let angle = Math.atan2(solver.handY - solver.spineY, x);
    if (angle < -Math.PI / 2) angle += 2 * Math.PI;
    return this.heading === 'left' ? angle / Math.PI : 1 - angle / Math.PI;
  }

  /** Angular velocity of the hand about the spine, rad/s. */
  private handSpin(): number {
    const { solver, handVelocity } = this;
    const rx = solver.handX - solver.spineX;
    const ry = solver.handY - solver.spineY;
    const spin = (rx * handVelocity[1]! - ry * handVelocity[0]!) / Math.max(rx * rx + ry * ry, 16);
    return Math.min(Math.max(spin, -FASTEST_SPIN), FASTEST_SPIN);
  }

  /** Angular velocity about the spine of the page as a whole, rad/s. */
  private pageSpin(): number {
    const { solver } = this;
    const { count, x, y, vx, vy } = solver;
    let momentum = 0;
    let inertia = 0;
    for (let i = 0; i < count; i++) {
      const rx = x[i]! - solver.spineX;
      const ry = y[i]! - solver.spineY;
      momentum += rx * vy[i]! - ry * vx[i]!;
      inertia += rx * rx + ry * ry;
    }
    return momentum / inertia;
  }

  /**
   * Governs how fast a free page turns about the spine, and leaves its shape to the simulation.
   *
   * A leaf of 14 cm carries more than its own mass of air along with it (added mass π/4·ρₐ·width =
   * 0.013 g/cm² against 0.010 for the paper), so it gathers way slowly, comes to a steady speed, and
   * is braked as it nears the stack by the air that has to escape from beneath. The difference to the
   * speed it has is made up as a pressure that grows towards the fore-edge, which is why that trails.
   */
  private float(spin: number): void {
    const direction = this.heading === 'left' ? 1 : -1;
    const remaining = Math.PI * (this.heading === 'left' ? 1 - this._progress : this._progress);
    // Gravity has no hold on an upright page; one that is on its way gets across all the same.
    const lean = Math.min(Math.max(1 - (remaining - 0.8) / 1.2, 0.45), 1);
    const escape = remaining / (remaining + FEEL.landing);
    // Haste is spent by the time the page arrives, so that it comes down no harder.
    const pace = 1 + (this.pace - 1) * escape;
    const steady = FEEL.fallSpeed * pace * lean * escape + ARRIVAL;
    const speed = direction * spin;
    // What gravity has done since the last tick. It may slow neither the page on its way up nor hurry
    // it on its way down; whatever else has acted on the page counts.
    if (Number.isNaN(this.fallRate)) this.fallRate = speed;
    const pull = -direction * this.weightSpin();
    let before = pull > 0 ? speed + pull : speed;
    if (before > this.fallRate) before = this.fallRate;
    // A sheet let go while bent springs straight, which must not throw it back.
    else if (remaining > 0.5) before += RESOLVE * (this.fallRate - before);
    const time = before < steady ? FEEL.inertia / pace : BRAKING + (escape * FEEL.inertia) / 2;
    this.fallRate = before + (steady - before) * (1 - Math.exp(-TICK / time));
    // Lying down is gravity's business: nothing presses the page onto the stack.
    if (this.fallRate > speed && remaining < 0.15) return;
    this.push(direction * (this.fallRate - speed), FEEL.trail);
  }

  /** Angular velocity about the spine that the page's weight gives it in one tick, rad/s. */
  private weightSpin(): number {
    const { solver } = this;
    const { count, x, y } = solver;
    let torque = 0;
    let inertia = 0;
    for (let i = 0; i < count; i++) {
      const rx = x[i]! - solver.spineX;
      const ry = y[i]! - solver.spineY;
      torque -= rx * GRAVITY;
      inertia += rx * rx + ry * ry;
    }
    return (torque / inertia) * TICK;
  }

  /** Changes the turning speed by `change` rad/s, by impulses that grow as r^(1 + trail). */
  private push(change: number, trail: number): void {
    const { solver, columns } = this;
    const { count, x, y, vx, vy } = solver;
    let inertia = 0;
    let effect = 0;
    for (let i = 0; i < count; i++) {
      const rx = x[i]! - solver.spineX;
      const ry = y[i]! - solver.spineY;
      const r2 = rx * rx + ry * ry;
      inertia += r2;
      effect += r2 * ((i % columns) / (columns - 1)) ** trail;
    }
    const scale = (change * inertia) / effect;
    for (let i = 0; i < count; i++) {
      const c = i % columns;
      if (c === 0) continue;
      const s = scale * (c / (columns - 1)) ** trail;
      vx[i] = vx[i]! - s * (y[i]! - solver.spineY);
      vy[i] = vy[i]! + s * (x[i]! - solver.spineX);
    }
  }

  private updateHeading(): void {
    if (this.turn.active || this.committed) return;
    const { solver } = this;
    let left: boolean;
    if (this.held && this.holdU > 0.4) {
      // The reader's intent: where the hand is, and where it is going.
      left = solver.handX + this.handVelocity[0]! * FLICK_REACH < solver.spineX;
    } else {
      // Once let go, only a clear move to the other side changes its mind.
      const margin = this.held ? 0 : 0.3;
      const landing = this._progress + this.progressRate * 0.1;
      left = this.heading === 'left' ? landing > 0.5 - margin : landing > 0.5 + margin;
    }
    this.heading = left ? 'left' : 'right';
  }

  private measureProgress(): number {
    const { solver, columns, rows } = this;
    let x = 0;
    let y = 0;
    const from = columns >> 1;
    for (let r = 0; r < rows; r += 2) {
      for (let c = from; c < columns; c++) {
        x += solver.x[r * columns + c]!;
        y += solver.y[r * columns + c]!;
      }
    }
    const n = ((rows + 1) >> 1) * (columns - from);
    const arm = 0.7 * this.width;
    const rise = (sign: number) =>
      Math.atan2(solver.ground(solver.spineX + sign * arm, 0) - solver.spineY, arm);
    const start = rise(1);
    const end = Math.PI - rise(-1);
    let angle = Math.atan2(y / n - solver.spineY, x / n - solver.spineX);
    if (angle < -Math.PI / 2) angle += 2 * Math.PI;
    return Math.min(Math.max((angle - start) / (end - start), 0), 1);
  }

  /** Fastest point, averaged over the tick, so that chatter between substeps does not count. */
  private maxSpeed(): number {
    const { solver, previous } = this;
    const { count, x, y, z } = solver;
    let max = 0;
    for (let i = 0, k = 0; i < count; i++, k += 3) {
      const dx = x[i]! - previous[k]!;
      const dy = y[i]! - previous[k + 1]!;
      const dz = z[i]! - previous[k + 2]!;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > max) max = d2;
    }
    return Math.sqrt(max) / TICK;
  }

  private fallAsleep(): void {
    const { solver, restHeights } = this;
    this.resting = true;
    solver.still();
    for (let k = 0; k < restHeights.length; k++) restHeights[k] = this.probe(k);
  }

  private groundMoved(): boolean {
    for (let k = 0; k < this.restHeights.length; k++) {
      if (Math.abs(this.probe(k) - this.restHeights[k]!) > 2e-3) return true;
    }
    return false;
  }

  private probe(k: number): number {
    const { solver, columns, rows } = this;
    const c = Math.round(((columns - 1) * ((k % 4) + 1)) / 4);
    const r = Math.round(((rows - 1) * Math.floor(k / 4)) / 2);
    const i = r * columns + c;
    return solver.ground(solver.x[i]!, solver.z[i]!);
  }
}

/**
 * Orthonormal basis, over the points of a grid, of the smooth deformations of a leaf bound at u = 0:
 * u, u², u³ times 1, v, v². Rows of points, column by column, like the solver's.
 */
function smoothModes(columns: number, rows: number): Float64Array[] {
  const modes: Float64Array[] = [];
  for (let m = 0; m < SMOOTH; m++) {
    const mode = new Float64Array(columns * rows);
    for (let i = 0; i < mode.length; i++) {
      const u = (i % columns) / (columns - 1);
      const v = (2 * Math.floor(i / columns)) / (rows - 1) - 1;
      mode[i] = u ** (1 + (m % 3)) * v ** Math.floor(m / 3);
    }
    // Twice, against loss of precision.
    for (let pass = 0; pass < 2; pass++) {
      for (const other of modes) {
        let along = 0;
        for (let i = 0; i < mode.length; i++) along += mode[i]! * other[i]!;
        for (let i = 0; i < mode.length; i++) mode[i] = mode[i]! - along * other[i]!;
      }
    }
    const length = Math.hypot(...mode);
    modes.push(mode.map((value) => value / length));
  }
  return modes;
}
