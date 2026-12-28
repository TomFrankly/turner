import type { BookDimensions } from '@turner/core';
import { isNotebook } from '@turner/cover/notebook-size';
import { PaperSheet } from '@turner/paper';
import {
  type BufferAttribute,
  type BufferGeometry,
  Group,
  Mesh,
  Vector3,
  type Color,
  type Material,
  type MeshDepthMaterial,
  type Texture,
} from 'three';
import { GRIDS } from './flying-leaf.ts';
import { Glide } from './glide.ts';
import { blockTime, leavesIn, type Flight, type Side } from './leaf-ledger.ts';
import { EDGE_LEAVES, PaperMaterial, punchedFor } from './materials.ts';
import { dynamicGeometry, gutterDepth, gutterShade } from './page-block.ts';
import type { BookPose } from './pose.ts';
import { layLeaf, LEAF_POINTS, type LeafCurves } from './stack-profile.ts';

/** Leaves of the block that are computed; the others lie between them. */
const LAYERS = 7;
/** Cross-sections from head to foot. */
const ROWS = 7;
/** Bend of a thin block at mid-lift, rad. More than about 0.45, and blocks turning together could cross. */
const LARGEST_CURL = 0.42;
/** Thickness at which a block bends half as far, cm. */
const STIFF = 1;
/** The foot, where the hand holds it, runs ahead of the head by this many seconds. */
const TWIST = 0.022;
/** Distance that a block keeps from a leaf that it follows; none is left where both come down. */
const CLEARANCE = 0.35;
/** Share of the way at which a block is heard to come down. */
const TOUCH = 0.985;

/**
 * Leaves turned over together. The block is as thick as the leaves it is made of, and at both ends of its
 * way it is precisely a slice of the stack there, so that leaves pass between stacks and blocks unseen.
 */
export class LeafBlock extends Group {
  flight: Flight | null = null;
  /** 0 lying on the right, 1 lying on the left. */
  readonly motion = new Glide(0);
  /** Its two outer pages, as an obstacle to single leaves: the first recto and the last verso. */
  readonly faces: readonly [PaperSheet, PaperSheet];
  /** Middle of the fore-edge and its velocity, book-local. */
  readonly edge = new Vector3();
  readonly edgeVelocity = new Vector3();

  private readonly dimensions: BookDimensions;
  private readonly recto: Mesh<BufferGeometry, PaperMaterial>;
  private readonly verso: Mesh<BufferGeometry, PaperMaterial>;
  private readonly edges: Mesh;
  /** Curves of all layers, first leaf first, for each row in turn. */
  private readonly curves: LeafCurves;
  private readonly shares = new Float64Array(ROWS);
  private flexibility = 0;
  /** As `motion.value`, unless something is in the way. */
  private place = 0;

  constructor(
    dimensions: BookDimensions,
    blank: Texture,
    ground: Color,
    fibres: Texture,
    edgeMaterial: Material,
    shadow: MeshDepthMaterial,
  ) {
    super();
    this.dimensions = dimensions;
    const points = () => new Float32Array(ROWS * LAYERS * LEAF_POINTS);
    this.curves = { x: points(), y: points(), nx: points(), ny: points(), u: points() };
    const paper = (mirrored: boolean) =>
      new PaperMaterial({
        map: blank,
        normalMap: fibres,
        ground,
        punched: punchedFor(dimensions, mirrored),
      });
    this.recto = new Mesh(createPage(true), paper(false));
    this.verso = new Mesh(createPage(false), paper(true));
    this.edges = new Mesh(createEdges(isNotebook(dimensions)), edgeMaterial);
    for (const mesh of [this.recto, this.verso, this.edges]) {
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.customDepthMaterial = shadow;
      mesh.frustumCulled = false;
    }
    for (const mesh of [this.recto, this.verso]) {
      const position = mesh.geometry.attributes.position as BufferAttribute;
      for (let i = 0; i < position.count; i++)
        position.setZ(i, this.rowZ(Math.floor(i / LEAF_POINTS)));
    }
    const face = () =>
      new PaperSheet({
        width: dimensions.pageWidth,
        height: dimensions.pageHeight,
        columns: GRIDS.coarse[0],
        rows: GRIDS.coarse[1],
      });
    this.faces = [face(), face()];
    this.add(this.recto, this.verso, this.edges);
    this.visible = false;
  }

  get inUse(): boolean {
    return this.flight !== null;
  }

  /** How hard it comes down: 0 laid down, 1 turned briskly. */
  get strength(): number {
    const thickness = (this.flight ? leavesIn(this.flight) : 1) * this.dimensions.leafThickness;
    return 0.45 + 0.4 * Math.min(1, thickness / 2);
  }

  /** Lifts off a stack. `like` is a block already in the air, whose bend this one shares. */
  start(flight: Flight, like?: LeafBlock): void {
    this.flight = flight;
    this.motion.copy(new Glide(flight.side === 'left' ? 0 : 1));
    this.place = this.motion.value;
    this.flexibility =
      like?.flexibility ??
      LARGEST_CURL / (1 + (leavesIn(flight) * this.dimensions.leafThickness) / STIFF);
    this.edgeVelocity.set(0, 0, 0);
    this.visible = true;
  }

  /** Comes off another block in the air. */
  partFrom(other: LeafBlock, flight: Flight): void {
    this.start(flight, other);
    this.motion.copy(other.motion);
    this.place = other.place;
  }

  /** Goes to the side its flight is bound for, from wherever it is. */
  send(): void {
    const goal = this.flight!.side === 'left' ? 1 : 0;
    // It may have been held up.
    this.motion.value = this.place;
    const { value, velocity } = this.motion;
    const way = Math.abs(goal - value);
    // Turning a moving block round takes longer than setting out from rest.
    const against = Math.max(0, goal === 1 ? -velocity : velocity);
    const time = blockTime(leavesIn(this.flight!)) * (0.45 + 0.55 * way) + 0.12 * against;
    this.motion.to(goal, time);
  }

  /** How far it has turned: 0 lying on the right, 1 lying on the left. */
  get progress(): number {
    return this.place;
  }

  /** Moves on, but not past a leaf at the given progress on the way to the same stack. */
  step(dt: number, leaf?: number): void {
    const { motion } = this;
    if (!motion.done) motion.step(dt);
    const before = this.place;
    const value = Math.max(0, Math.min(1, motion.value));
    this.place = value;
    if (leaf === undefined || dt === 0) return;
    const left = this.flight!.side === 'left';
    const way = left ? leaf : 1 - leaf;
    const limit = way - CLEARANCE * way * (1 - way);
    // It waits where it is rather than back away.
    if (left) this.place = Math.min(value, Math.max(before, limit));
    else this.place = Math.max(value, Math.min(before, 1 - limit));
    if (this.place === value) return;
    motion.velocity = (this.place - before) / dt;
    this.send();
  }

  /**
   * Meets the block next to it on the right, which has come up to it or overtaken it. Bound for the same
   * side they go on as one, at their common speed; otherwise the other one is turned away.
   */
  meet(next: LeafBlock): void {
    const { motion } = this;
    if (next.flight!.side === this.flight!.side) {
      const mass = leavesIn(this.flight!);
      const other = leavesIn(next.flight!);
      motion.velocity = (motion.velocity * mass + next.motion.velocity * other) / (mass + other);
    } else {
      next.place = this.place;
      next.motion.velocity = Math.min(motion.velocity, next.motion.velocity);
      next.send();
    }
  }

  get touches(): boolean {
    const value = this.place;
    return (this.flight!.side === 'left' ? value : 1 - value) > TOUCH;
  }

  get down(): boolean {
    return this.motion.done && this.place === (this.flight!.side === 'left' ? 1 : 0);
  }

  finish(): void {
    this.flight = null;
    this.visible = false;
  }

  setMaps(recto: Texture, verso: Texture): void {
    this.recto.material.setMaps(recto);
    this.verso.material.setMaps(verso);
  }

  /**
   * Rebuilds the block. `onRight` and `onLeft` count the leaves between it and either board, and `ahead` is the
   * block next to it on the left, which it may not overtake.
   */
  update(pose: BookPose, onLeft: number, onRight: number, dt: number, ahead?: LeafBlock): void {
    const { dimensions: d, curves, motion, shares } = this;
    const leaves = leavesIn(this.flight!);
    const from = pose.rightBoardAngle;
    const to = pose.leftBoardAngle;
    const upright = Math.PI / 2 - pose.tilt;
    for (let r = 0; r < ROWS; r++) {
      const foot = (2 * r) / (ROWS - 1) - 1;
      const middle = this.place;
      let share = middle + TWIST * motion.velocity * foot * Math.sin(Math.PI * middle);
      share = Math.max(0, Math.min(1, share, ahead ? ahead.shares[r]! : 1));
      shares[r] = share;
      const angle = from + (to - from) * share;
      const curl = this.flexibility * Math.sin(2 * Math.PI * share);
      const leftward = angle > upright;
      for (let layer = 0; layer < LAYERS; layer++) {
        const before = (leaves * layer) / (LAYERS - 1);
        const at = (r * LAYERS + layer) * LEAF_POINTS;
        if (leftward) {
          const depth = (onLeft + before) * d.leafThickness;
          layLeaf(d, pose, -1, Math.PI - angle, depth, -curl, curves, at);
          // Its upper side, on the left, is the verso; normals are to be those of the recto.
          for (let i = at; i < at + LEAF_POINTS; i++) {
            curves.nx[i] = -curves.nx[i]!;
            curves.ny[i] = -curves.ny[i]!;
          }
        } else {
          const depth = (onRight + leaves - before) * d.leafThickness;
          layLeaf(d, pose, 1, angle, depth, curl, curves, at);
        }
      }
    }
    this.updatePage(this.recto, 0);
    this.updatePage(this.verso, LAYERS - 1);
    this.updateEdges();
    this.faces[0].place((u, v, out) => this.pointAt(0, u, v, out));
    this.faces[1].place((u, v, out) => this.pointAt(LAYERS - 1, u, v, out));

    const { x, y } = this.edge;
    const middle = ((ROWS >> 1) * LAYERS + (LAYERS >> 1) + 1) * LEAF_POINTS - 1;
    this.edge.set(curves.x[middle]!, curves.y[middle]!, 0);
    if (dt > 0) this.edgeVelocity.set(this.edge.x - x, this.edge.y - y, 0).divideScalar(dt);
  }

  dispose(): void {
    for (const mesh of [this.recto, this.verso, this.edges]) mesh.geometry.dispose();
    this.recto.material.dispose();
    this.verso.material.dispose();
  }

  private rowZ(row: number): number {
    return (row / (ROWS - 1) - 0.5) * this.dimensions.pageHeight;
  }

  /** The point at `u` (0 spine, 1 fore-edge) and `v` (0 head, 1 foot) of a layer. */
  private pointAt(
    layer: number,
    u: number,
    v: number,
    out: { x: number; y: number; z: number },
  ): void {
    const { curves } = this;
    const row = Math.min(ROWS - 2, Math.floor(v * (ROWS - 1)));
    const t = v * (ROWS - 1) - row;
    out.x = out.y = 0;
    out.z = (v - 0.5) * this.dimensions.pageHeight;
    for (let k = 0; k < 2; k++) {
      const base = ((row + k) * LAYERS + layer) * LEAF_POINTS;
      let i = 1;
      while (i < LEAF_POINTS - 1 && curves.u[base + i]! < u) i++;
      const a = curves.u[base + i - 1]!;
      const s = (u - a) / (curves.u[base + i]! - a);
      const share = k === 0 ? 1 - t : t;
      for (const axis of ['x', 'y'] as const) {
        const values = curves[axis];
        const p = values[base + i - 1]!;
        out[axis] += share * (p + (values[base + i]! - p) * s);
      }
    }
  }

  private updatePage(mesh: Mesh, layer: number): void {
    const { curves, dimensions } = this;
    const { position, normal, uv, color } = mesh.geometry.attributes as Record<
      string,
      BufferAttribute
    >;
    const sign = layer === 0 ? 1 : -1;
    for (let r = 0, v = 0; r < ROWS; r++) {
      const base = (r * LAYERS + layer) * LEAF_POINTS;
      for (let i = 0; i < LEAF_POINTS; i++, v++) {
        const p = base + i;
        const u = curves.u[p]!;
        const shade = gutterShade(u * dimensions.pageWidth, gutterDepth(dimensions));
        position!.setXY(v, curves.x[p]!, curves.y[p]!);
        normal!.setXYZ(v, curves.nx[p]! * sign, curves.ny[p]! * sign, 0);
        uv!.setX(v, layer === 0 ? u : 1 - u);
        color!.setXYZ(v, shade, shade, shade);
      }
    }
    for (const attribute of [position, normal, uv, color]) attribute!.needsUpdate = true;
  }

  private updateEdges(): void {
    const { curves } = this;
    const { position, normal, uv } = this.edges.geometry.attributes as Record<
      string,
      BufferAttribute
    >;
    const { first } = this.flight!;
    const step = leavesIn(this.flight!) / (LAYERS - 1);
    let o = 0;
    for (const row of [0, ROWS - 1]) {
      for (let layer = 0; layer < LAYERS; layer++) {
        const v = (first + step * layer) / EDGE_LEAVES;
        for (let i = 0; i < LEAF_POINTS; i++, o++) {
          const p = (row * LAYERS + layer) * LEAF_POINTS + i;
          position!.setXYZ(o, curves.x[p]!, curves.y[p]!, this.rowZ(row));
          normal!.setXYZ(o, 0, 0, row === 0 ? -1 : 1);
          uv!.setXY(o, curves.u[p]! * 1.5, v);
        }
      }
    }
    const strips = isNotebook(this.dimensions) ? 2 : 1;
    for (let strip = 0; strip < strips; strip++) {
      const end = (row: number, layer: number) =>
        (row * LAYERS + Math.max(0, Math.min(LAYERS - 1, layer)) + 1 - strip) * LEAF_POINTS -
        1 +
        strip;
      for (let r = 0; r < ROWS; r++) {
        for (let layer = 0; layer < LAYERS; layer++, o++) {
          const p = end(r, layer);
          const dx = curves.x[end(r, layer - 1)]! - curves.x[end(r, layer + 1)]!;
          const dy = curves.y[end(r, layer - 1)]! - curves.y[end(r, layer + 1)]!;
          const scale = (strip === 0 ? 1 : -1) / (Math.hypot(dx, dy) || 1);
          position!.setXYZ(o, curves.x[p]!, curves.y[p]!, this.rowZ(r));
          normal!.setXYZ(o, dy * scale, -dx * scale, 0);
          uv!.setXY(o, (2 * r) / (ROWS - 1), (first + step * layer) / EDGE_LEAVES);
        }
      }
    }
    for (const attribute of [position, normal, uv]) attribute!.needsUpdate = true;
  }
}

/** Two triangles over a-b / c-d. */
function quad(index: number[], a: number, b: number, c: number, d: number): void {
  index.push(a, b, c, c, b, d);
}

/** A page: rows of points from the head to the foot, each from the spine to the fore-edge. */
function createPage(recto: boolean): BufferGeometry {
  const index: number[] = [];
  const count = ROWS * LEAF_POINTS;
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) uv[i * 2 + 1] = Math.floor(i / LEAF_POINTS) / (ROWS - 1);
  for (let r = 0; r + 1 < ROWS; r++) {
    for (let i = 0; i + 1 < LEAF_POINTS; i++) {
      const a = r * LEAF_POINTS + i;
      if (recto) quad(index, a, a + LEAF_POINTS, a + 1, a + LEAF_POINTS + 1);
      else quad(index, a, a + 1, a + LEAF_POINTS, a + LEAF_POINTS + 1);
    }
  }
  return dynamicGeometry(new Float32Array(count * 3), uv, index, true);
}

/** The cut edges: head, foot, and fore-edge, and the bound edge if it is in sight. */
function createEdges(bound: boolean): BufferGeometry {
  const index: number[] = [];
  const face = LAYERS * LEAF_POINTS;
  for (let end = 0; end < 2; end++) {
    for (let layer = 0; layer + 1 < LAYERS; layer++) {
      for (let i = 0; i + 1 < LEAF_POINTS; i++) {
        const a = end * face + layer * LEAF_POINTS + i;
        if (end === 0) quad(index, a, a + 1, a + LEAF_POINTS, a + LEAF_POINTS + 1);
        else quad(index, a, a + LEAF_POINTS, a + 1, a + LEAF_POINTS + 1);
      }
    }
  }
  const strips = bound ? 2 : 1;
  for (let strip = 0; strip < strips; strip++) {
    for (let r = 0; r + 1 < ROWS; r++) {
      for (let layer = 0; layer + 1 < LAYERS; layer++) {
        const a = face * 2 + (strip * ROWS + r) * LAYERS + layer;
        if (strip === 0) quad(index, a, a + LAYERS, a + 1, a + LAYERS + 1);
        else quad(index, a, a + 1, a + LAYERS, a + LAYERS + 1);
      }
    }
  }
  const count = face * 2 + strips * ROWS * LAYERS;
  return dynamicGeometry(new Float32Array(count * 3), new Float32Array(count * 2), index, false);
}
