import type { BookDimensions } from '@turner/core';
import { coilOf, isNotebook } from '@turner/cover/notebook-size';
import {
  PaperSheet,
  type PaperSheetOptions,
  SheetSurface,
  type SupportSurface,
} from '@turner/paper';
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Mesh,
  Vector3,
  type Color,
  type MeshDepthMaterial,
  type Texture,
} from 'three';
import type { Flight, Side } from './leaf-ledger.ts';
import { PaperMaterial, punchedFor } from './materials.ts';
import { gutterDepth, gutterShade } from './page-block.ts';
import type { StackProfile } from './stack-profile.ts';

/** Seconds in which a sheet taken off a stack passes from the stack's shape to the simulation's. */
const LIFT_BLEND = 0.05;
/** The same on landing. */
const LANDING_BLEND = 0.1;
/** A free sheet has landed, though not quite come to rest, when it is this close to the stack, cm. */
const LANDING_DISTANCE = 0.15;
/** Below this progress there is no need to measure. */
const LANDING_PROGRESS = 0.98;
/** It is heard to touch when this share of its outer half is within this distance of the stack, cm. */
const TOUCH_SHARE = 0.3;
const TOUCH_DISTANCE = 0.25;
const TOUCH_PROGRESS = 0.85;
/** Height above a stack below which nothing of the leaf is drawn, cm. */
const CLEARANCE = 0.01;
/** Depth in a stack at which a point is shaded like the page that it lies on, cm. */
const PRESSED = 0.1;
/** Distance from the coil over which a leaf gives way to its wire, cm. */
const THREAD_REACH = 3;
/** What hangs out past head and foot by more than this may hang lower, cm. */
const OVERHANG = 0.3;
/** Edge speed of a leaf turned briskly by hand, cm/s, and how quickly past speed is forgotten, s. */
const BRISK = 60;
const MOMENTUM_MEMORY = 0.35;
/** Simulation grid, columns by rows. A sheet in a riffle is glimpsed, and costs a quarter as much. */
export const GRIDS = { fine: [21, 29], coarse: [13, 17] } as const;
const SUBDIVISIONS = { fine: 4, coarse: 5 } as const;
/** A leaf on a coil turns freely in its holes and is as stiff there as anywhere. */
const LOOSE = { gutter: 0, nearBinding: 1 };
export type LeafDetail = keyof typeof GRIDS;

/**
 * A leaf off its stack: the simulated sheet and the mesh that shows it.
 *
 * Leaves at rest are drawn by the stacks, whose shape is exact. The blend at either end of a
 * flight hides the hair's breadth by which the simulation differs from it.
 */
export class FlyingLeaf {
  readonly sheet: PaperSheet;
  readonly mesh: Mesh<BufferGeometry, PaperMaterial>;
  readonly detail: LeafDetail;
  /** Null once landed, while the last of the blend plays out. */
  flight: Flight | null = null;
  held = false;
  /** Lifted a little under a hovering pointer. */
  peeking = false;
  /** Side the simulation last reported, to tell its own changes of mind from ours. */
  lastSide: Side = 'right';
  /** Middle of the fore-edge and its velocity, book-local. */
  readonly edge = new Vector3();
  readonly edgeVelocity = new Vector3();

  /** Greatest speed of the edge of late, fading, cm/s. */
  private recentSpeed = 0;
  private touched = false;

  private readonly surface: SheetSurface;
  private readonly dimensions: BookDimensions;
  /** 1 follows the simulation, 0 the stack's profile. */
  private weight = 0;
  private profile: StackProfile | null = null;
  private readonly point = { x: 0, y: 0 };
  private readonly place = { x: 0, y: 0, nx: 0, ny: 1 };

  constructor(
    dimensions: BookDimensions,
    support: SupportSurface,
    blank: Texture,
    ground: Color,
    fibres: Texture,
    shadow: MeshDepthMaterial,
    detail: LeafDetail,
    pivot?: PaperSheetOptions['pivot'],
  ) {
    this.dimensions = dimensions;
    this.detail = detail;
    this.sheet = new PaperSheet({
      width: dimensions.pageWidth,
      height: dimensions.pageHeight,
      support,
      columns: GRIDS[detail][0],
      rows: GRIDS[detail][1],
      ...(pivot && { pivot, material: LOOSE }),
    });
    this.surface = new SheetSurface(this.sheet.columns, this.sheet.rows, SUBDIVISIONS[detail]);
    const geometry = new BufferGeometry();
    const { positions, normals, uvs, indices, columns, rows } = this.surface;
    const colour = new Float32Array(positions.length);
    for (let i = 0; i < columns * rows; i++) {
      const shade = gutterShade(uvs[i * 2]! * dimensions.pageWidth, gutterDepth(dimensions));
      colour.fill(shade, i * 3, i * 3 + 3);
    }
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('normal', new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new BufferAttribute(colour, 3));
    geometry.setIndex(new BufferAttribute(indices, 1));
    this.mesh = new Mesh(
      geometry,
      new PaperMaterial({
        map: blank,
        back: blank,
        normalMap: fibres,
        ground,
        punched: punchedFor(dimensions),
      }),
    );
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.customDepthMaterial = shadow;
    // The bounds change every frame, and the book is nearly always in view.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  get inUse(): boolean {
    return this.mesh.visible;
  }

  /** Whether the sheet has come down, in all its parts, on the stack of the given shape. */
  isDown(profile: StackProfile): boolean {
    const { flight, sheet, point } = this;
    if (this.held || !flight) return false;
    if (sheet.atRest) return true;
    const near = flight.side === 'left' ? sheet.progress : 1 - sheet.progress;
    if (near < LANDING_PROGRESS || sheet.grabbed) return false;
    const { columns, rows, positions } = sheet;
    for (const c of [columns >> 1, columns - 1]) {
      profile.pointAt(c / (columns - 1), point);
      for (let r = 0; r < rows; r++) {
        const i = (r * columns + c) * 3;
        const distance = Math.hypot(positions[i]! - point.x, positions[i + 1]! - point.y);
        if (distance > LANDING_DISTANCE) return false;
      }
    }
    return true;
  }

  /** How hard the sheet would come down, judged by its recent motion: 0 laid down, 1 turned briskly. */
  get strength(): number {
    return Math.min(1, this.recentSpeed / BRISK);
  }

  /** True once per descent, when enough of the sheet first meets the stack of the given shape. */
  takeTouch(profile: StackProfile): boolean {
    const { flight, sheet, point } = this;
    if (this.held || !flight) return false;
    const near = flight.side === 'left' ? sheet.progress : 1 - sheet.progress;
    if (near < TOUCH_PROGRESS) this.touched = false;
    if (near < TOUCH_PROGRESS || this.touched) return false;
    const { columns, rows, positions } = sheet;
    const from = columns >> 1;
    let close = 0;
    for (let c = from; c < columns; c++) {
      profile.pointAt(c / (columns - 1), point);
      for (let r = 0; r < rows; r++) {
        const i = (r * columns + c) * 3;
        const distance = Math.hypot(positions[i]! - point.x, positions[i + 1]! - point.y);
        if (distance < TOUCH_DISTANCE) close++;
      }
    }
    this.touched = close >= TOUCH_SHARE * (columns - from) * rows;
    return this.touched;
  }

  /** Lifts off from `side`, whose top page has the shape of `profile`. */
  start(flight: Flight, side: Side, profile: StackProfile, spineX: number, spineY: number): void {
    this.flight = flight;
    this.profile = profile;
    this.weight = 0;
    this.held = this.peeking = false;
    this.sheet.setSpine(spineX, spineY);
    this.sheet.reset(side);
    this.lastSide = side;
    this.mesh.visible = true;
    this.surface.update(this.sheet.positions);
    this.readEdge();
    this.edgeVelocity.set(0, 0, 0);
    this.recentSpeed = 0;
    this.touched = false;
  }

  /** The leaf has joined a stack; from here on the mesh only eases into that stack's shape. */
  settle(profile: StackProfile): void {
    this.flight = null;
    this.profile = profile;
  }

  finish(): void {
    this.flight = null;
    this.mesh.visible = false;
  }

  /**
   * Rebuilds the mesh after the simulation has been stepped. The stacks are those on either side of it, and
   * `axis` is that of the coil of a notebook.
   */
  update(
    dt: number,
    left: StackProfile,
    right: StackProfile,
    axis: { gutterX: number; gutterY: number },
  ): void {
    this.weight += this.flight ? dt / LIFT_BLEND : -dt / LANDING_BLEND;
    this.weight = Math.max(0, Math.min(1, this.weight));
    if (!this.flight && this.weight === 0) {
      this.finish();
      return;
    }
    this.surface.update(this.sheet.positions);
    if (isNotebook(this.dimensions)) this.thread(axis);
    this.clear(left, right);
    if (this.weight < 1 && this.profile) this.blend(this.profile);
    const { position, normal } = this.mesh.geometry.attributes;
    (position as BufferAttribute).needsUpdate = true;
    (normal as BufferAttribute).needsUpdate = true;

    const { x, y, z } = this.edge;
    this.readEdge();
    if (dt > 0) {
      this.edgeVelocity.set(this.edge.x - x, this.edge.y - y, this.edge.z - z).divideScalar(dt);
      this.recentSpeed = Math.max(
        this.edgeVelocity.length(),
        this.recentSpeed * Math.exp(-dt / MOMENTUM_MEMORY),
      );
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private readEdge(): void {
    const { columns, rows, positions } = this.surface;
    const i = ((rows >> 1) * columns + columns - 1) * 3;
    this.edge.set(positions[i]!, positions[i + 1]!, positions[i + 2]!);
  }

  /**
   * Brings to the surface what is drawn inside a stack. Contact is only made at the points of the grid, and the
   * chords between them cut the shoulders of the stacks at the gutter, where the page would seem to come
   * off the spine; a corner bent up sharply can sag between them as well.
   */
  private clear(left: StackProfile, right: StackProfile): void {
    const { columns, positions, normals } = this.surface;
    const { spineX } = this.sheet.solver;
    const { place } = this;
    const half = this.dimensions.pageHeight / 2;
    const peak = Math.max(left.peak, right.peak) + CLEARANCE;
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i + 1]! >= peak || i % (columns * 3) === 0) continue;
      const x = positions[i]!;
      const y = positions[i + 1]!;
      const isLeft = x < spineX;
      const stack = isLeft ? left : right;
      if (stack.thickness === 0 || y >= stack.heightAt(x) + CLEARANCE) continue;
      const out = Math.max(0, Math.abs(positions[i + 2]!) - half) / OVERHANG;
      if (out >= 1) continue;
      stack.nearest(x, y, place);
      const lift = (1 - out) * (1 - out);
      const depth = Math.sqrt((place.x - x) ** 2 + (place.y - y) ** 2);
      positions[i] = x + (place.x + place.nx * CLEARANCE - x) * lift;
      positions[i + 1] = y + (place.y + place.ny * CLEARANCE - y) * lift;
      // The recto of a leaf on the left faces down.
      const sign = isLeft ? -1 : 1;
      const share = lift * Math.min(1, depth / PRESSED);
      const nx = normals[i]! + (sign * place.nx - normals[i]!) * share;
      const ny = normals[i + 1]! + (sign * place.ny - normals[i + 1]!) * share;
      const nz = normals[i + 2]! * (1 - share);
      const scale = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      normals[i] = nx * scale;
      normals[i + 1] = ny * scale;
      normals[i + 2] = nz * scale;
    }
  }

  /**
   * Keeps every hole on the wire. The simulation has one bound edge for the whole leaf; one that is twisted
   * leaves the coil in another direction at its head than at its foot, by more than the holes have room for.
   */
  private thread({ gutterX, gutterY }: { gutterX: number; gutterY: number }): void {
    const { columns, rows, positions } = this.surface;
    const { radius, wire, inset, hole } = coilOf(this.dimensions);
    const spacing = this.dimensions.pageWidth / (columns - 1);
    const at = inset / spacing;
    const cell = Math.floor(at);
    const share = at - cell;
    const reach = Math.ceil(THREAD_REACH / spacing);
    for (let r = 0; r < rows; r++) {
      const o = r * columns * 3;
      const a = o + cell * 3;
      const along = positions[a + 3]! - positions[a]!;
      const up = positions[a + 4]! - positions[a + 1]!;
      const x = positions[a]! + along * share - gutterX;
      const y = positions[a + 1]! + up * share - gutterY;
      const distance = Math.hypot(x, y);
      // The more aslant the wire crosses the leaf, the less room it leaves.
      const crossing = Math.abs(along * x + up * y) / (Math.hypot(along, up) * distance);
      const room = Math.max(0, crossing * (hole.width / 2 - 0.01) - wire);
      const off = distance - radius;
      const shift = (Math.max(-room, Math.min(room, off)) - off) / distance;
      if (shift === 0) continue;
      for (let c = 0; c < reach; c++) {
        const t = Math.max(0, (c - at) / (reach - at));
        const part = shift * (1 - t) * (1 - t) * (1 + 2 * t);
        positions[o + c * 3] = positions[o + c * 3]! + x * part;
        positions[o + c * 3 + 1] = positions[o + c * 3 + 1]! + y * part;
      }
    }
  }

  private blend(profile: StackProfile): void {
    const { columns, rows, positions, normals } = this.surface;
    const t = this.weight * this.weight * (3 - 2 * this.weight);
    const { point, dimensions } = this;
    const epsilon = 0.004;
    for (let c = 0; c < columns; c++) {
      const u = c / (columns - 1);
      profile.pointAt(Math.min(1, u + epsilon), point);
      const aheadX = point.x;
      const aheadY = point.y;
      profile.pointAt(Math.max(0, u - epsilon), point);
      const tx = aheadX - point.x;
      const ty = aheadY - point.y;
      const scale = 1 / (Math.hypot(tx, ty) || 1);
      profile.pointAt(u, point);
      // Recto normal: a quarter turn from the direction of the leaf.
      const nx = -ty * scale;
      const ny = tx * scale;
      // Clear of the stack's own page, which is already showing the same thing beneath.
      const lift = this.lastSide === 'left' ? -0.012 : 0.012;
      const x = point.x + nx * lift;
      const y = point.y + ny * lift;
      for (let r = 0; r < rows; r++) {
        const i = (r * columns + c) * 3;
        const z = (r / (rows - 1) - 0.5) * dimensions.pageHeight;
        positions[i] = x + (positions[i]! - x) * t;
        positions[i + 1] = y + (positions[i + 1]! - y) * t;
        positions[i + 2] = z + (positions[i + 2]! - z) * t;
        normals[i] = nx + (normals[i]! - nx) * t;
        normals[i + 1] = ny + (normals[i + 1]! - ny) * t;
        normals[i + 2] = normals[i + 2]! * t;
      }
    }
  }
}
