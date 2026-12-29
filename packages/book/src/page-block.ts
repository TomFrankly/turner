import type { BookDimensions } from '@turner/core';
import { coilOf, holeAt, isNotebook } from '@turner/cover/notebook-size';
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  Mesh,
  type Material,
  type MeshDepthMaterial,
} from 'three';
import { EDGE_LEAVES, type PaperMaterial } from './materials.ts';
import { blockThickness, type BookPose } from './pose.ts';
import type { Side } from './leaf-ledger.ts';
import { StackProfile } from './stack-profile.ts';

/** How deep the gutter between two open pages is: 1 where leaves are sewn, 0 where they lie flat on a coil. */
export const gutterDepth = (d: BookDimensions): number => (isNotebook(d) ? 0 : 1);

/** Stacks below this are not drawn, cm. */
const THINNEST = 1e-4;

/** Shade in the gutter, `distance` cm along the leaf from the spine. */
export function gutterShade(distance: number, openness: number): number {
  return 1 - openness * (0.5 * Math.exp(-distance / 0.35) + 0.16 * Math.exp(-distance / 1.6));
}

/** The leaves resting on one board: the visible page on top, and the three cut edges. */
export class PageBlock extends Group {
  readonly profile: StackProfile;
  /** The visible page, for picking. */
  readonly page: Mesh<BufferGeometry, PaperMaterial>;

  private empty = false;

  private readonly edges: Mesh;
  /** Insides of the holes for a coil. */
  private readonly holes: Mesh | null = null;
  private readonly dimensions: BookDimensions;
  private readonly mirrored: boolean;

  constructor(
    dimensions: BookDimensions,
    side: Side,
    pageMaterial: PaperMaterial,
    edgeMaterial: Material,
    shadow: MeshDepthMaterial,
    holeMaterial: Material = edgeMaterial,
  ) {
    super();
    this.dimensions = dimensions;
    this.mirrored = side === 'left';
    this.profile = new StackProfile(dimensions, side);
    this.page = new Mesh(this.createPage(), pageMaterial);
    this.edges = new Mesh(this.createEdges(), edgeMaterial);
    for (const mesh of [this.page, this.edges]) {
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.customDepthMaterial = shadow;
    }
    this.add(this.page, this.edges);
    if (isNotebook(dimensions)) {
      this.holes = new Mesh(createHoles(dimensions, this.mirrored), holeMaterial);
      this.holes.receiveShadow = true;
      this.add(this.holes);
    }
  }

  /** Shows `leaves` leaves, by default as many as the posture says lie on this side. */
  update(pose: BookPose, leaves?: number): void {
    this.profile.update(pose, leaves);
    this.show();
    if (!this.tangible) return;
    this.updatePage(pose);
    this.updateEdges();
    this.updateHoles();
  }

  /**
   * No leaf rests here, so that the inside of the cover is seen. The posture is ahead of that: it counts a
   * leaf as soon as it is on its way, and one that has left for a while longer.
   */
  set bare(bare: boolean) {
    this.empty = bare;
    this.show();
  }

  /** Whether a pointer finds pages here. While the only leaf is in the air, it is caught by where it belongs. */
  get tangible(): boolean {
    return this.profile.thickness > THINNEST;
  }

  private show(): void {
    this.visible = !this.empty && this.tangible;
  }

  dispose(): void {
    this.page.geometry.dispose();
    this.edges.geometry.dispose();
    this.holes?.geometry.dispose();
  }

  private createPage(): BufferGeometry {
    const { columns } = this.profile;
    const half = this.dimensions.pageHeight / 2;
    const count = columns * 2;
    const position = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const index: number[] = [];
    for (let i = 0; i < columns; i++) {
      position[i * 6 + 2] = -half;
      position[i * 6 + 5] = half;
      uv[i * 4 + 3] = 1;
      if (i < columns - 1) this.quad(index, i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    return dynamicGeometry(position, uv, index, true);
  }

  private createEdges(): BufferGeometry {
    const { columns, layers } = this.profile;
    const half = this.dimensions.pageHeight / 2;
    const face = columns * layers;
    // The bound edges are in sight only in a notebook.
    const strips = isNotebook(this.dimensions) ? 2 : 1;
    const count = face * 2 + layers * 2 * strips;
    const position = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const index: number[] = [];
    for (let end = 0; end < 2; end++) {
      for (let i = 0; i < face; i++) position[(end * face + i) * 3 + 2] = end === 0 ? -half : half;
      for (let layer = 0; layer < layers - 1; layer++) {
        for (let i = 0; i < columns - 1; i++) {
          const a = end * face + layer * columns + i;
          if (end === 1) this.quad(index, a, a + 1, a + columns, a + columns + 1);
          else this.quad(index, a + 1, a, a + columns + 1, a + columns);
        }
      }
    }
    for (let strip = 0; strip < strips; strip++) {
      for (let layer = 0; layer < layers; layer++) {
        const a = face * 2 + (strip * layers + layer) * 2;
        position[a * 3 + 2] = -half;
        position[a * 3 + 5] = half;
        if (layer === layers - 1) continue;
        if (strip === 0) this.quad(index, a, a + 2, a + 1, a + 3);
        else this.quad(index, a, a + 1, a + 2, a + 3);
      }
    }
    const geometry = dynamicGeometry(position, uv, index, false);
    const normal = geometry.attributes.normal as BufferAttribute;
    for (let i = 0; i < face * 2; i++) normal.setXYZ(i, 0, 0, i < face ? -1 : 1);
    return geometry;
  }

  /** Two triangles over a-b / c-d, wound for the right-hand stack and reversed for the left. */
  private quad(index: number[], a: number, b: number, c: number, d: number): void {
    if (this.mirrored) index.push(a, c, b, b, c, d);
    else index.push(a, b, c, c, b, d);
  }

  private updatePage(pose: BookPose): void {
    const { profile, dimensions, mirrored } = this;
    const { position, normal, uv, color } = this.page.geometry.attributes as Record<
      string,
      BufferAttribute
    >;
    const top = profile.top;
    const opening = Math.max(0, pose.leftBoardAngle - pose.rightBoardAngle) / Math.PI;
    const openness = Math.min(1, opening) * gutterDepth(dimensions);
    for (let i = 0; i < profile.columns; i++) {
      const u = profile.u[top + i]!;
      const shade = gutterShade(u * dimensions.pageWidth, openness);
      for (let k = 0; k < 2; k++) {
        const v = i * 2 + k;
        position!.setX(v, profile.x[top + i]!);
        position!.setY(v, profile.y[top + i]!);
        normal!.setXYZ(v, profile.nx[top + i]!, profile.ny[top + i]!, 0);
        uv!.setX(v, mirrored ? 1 - u : u);
        color!.setXYZ(v, shade, shade, shade);
      }
    }
    for (const attribute of [position, normal, uv, color]) attribute!.needsUpdate = true;
    this.page.geometry.computeBoundingSphere();
  }

  private updateEdges(): void {
    const { profile, dimensions } = this;
    const { columns, layers, x, y, u, thickness } = profile;
    const geometry = this.edges.geometry;
    const position = geometry.attributes.position as BufferAttribute;
    const normal = geometry.attributes.normal as BufferAttribute;
    const uv = geometry.attributes.uv as BufferAttribute;
    const face = columns * layers;
    const perLeaf = 1 / (EDGE_LEAVES * dimensions.leafThickness);
    for (let layer = 0; layer < layers; layer++) {
      // Counted from the front of the book on either side, so that every leaf keeps its own look.
      const depth = (thickness * layer) / (layers - 1);
      const v = perLeaf * (this.mirrored ? depth : blockThickness(dimensions) - depth);
      for (let i = 0; i < columns; i++) {
        const p = layer * columns + i;
        for (let end = 0; end < 2; end++) {
          const o = end * face + p;
          position.setX(o, x[p]!);
          position.setY(o, y[p]!);
          uv.setXY(o, u[p]! * 1.5, v);
        }
      }
      const strips = isNotebook(dimensions) ? 2 : 1;
      for (let strip = 0; strip < strips; strip++) {
        const at = strip === 0 ? columns - 1 : 0;
        const last = layer * columns + at;
        const below = Math.max(0, layer - 1) * columns + at;
        const above = Math.min(layers - 1, layer + 1) * columns + at;
        const dx = x[above]! - x[below]!;
        const dy = y[above]! - y[below]!;
        const scale = (this.mirrored === (strip === 0) ? -1 : 1) / (Math.hypot(dx, dy) || 1);
        for (let end = 0; end < 2; end++) {
          const o = face * 2 + (strip * layers + layer) * 2 + end;
          position.setX(o, x[last]!);
          position.setY(o, y[last]!);
          normal.setXYZ(o, dy * scale, -dx * scale, 0);
          uv.setXY(o, end * 2, v);
        }
      }
    }
    position.needsUpdate = normal.needsUpdate = uv.needsUpdate = true;
    geometry.computeBoundingSphere();
  }

  private updateHoles(): void {
    if (!this.holes) return;
    const { profile, dimensions: d } = this;
    const { inset, hole } = coilOf(d);
    const { x, y, top, thickness } = profile;
    const { position, uv } = this.holes.geometry.attributes as Record<string, BufferAttribute>;
    const perLeaf = 1 / (EDGE_LEAVES * d.leafThickness);
    // Leaves are straight at the coil, so that their first and last points give their direction there.
    const last = profile.columns - 1;
    for (let i = 0; i < position!.count; i++) {
      const upper = i % 2;
      const at = upper * top;
      const along =
        (inset + (hole.width / 2) * Math.cos((2 * Math.PI * (i >> 1)) / HOLE_SIDES)) / d.pageWidth;
      position!.setX(i, x[at]! + (x[at + last]! - x[at]!) * along);
      position!.setY(i, y[at]! + (y[at + last]! - y[at]!) * along);
      uv!.setY(i, upper * thickness * perLeaf);
    }
    position!.needsUpdate = uv!.needsUpdate = true;
    this.holes.geometry.computeBoundingSphere();
  }
}

const HOLE_SIDES = 10;

/** Tubes through the stack, seen from within; each has two points for every corner, the lower one first. */
function createHoles(d: BookDimensions, mirrored: boolean): BufferGeometry {
  const coil = coilOf(d);
  const count = coil.holes * HOLE_SIDES * 2;
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const index: number[] = [];
  for (let i = 0; i < count; i++) {
    const side = (i >> 1) % HOLE_SIDES;
    const first = i - (i % (HOLE_SIDES * 2));
    const angle = (2 * Math.PI * side) / HOLE_SIDES;
    position[i * 3 + 2] =
      holeAt(coil, Math.floor(i / (HOLE_SIDES * 2))) + (coil.hole.height / 2) * Math.sin(angle);
    uv[i * 2] = side / HOLE_SIDES;
    if (i % 2 === 1) continue;
    const next = first + ((side + 1) % HOLE_SIDES) * 2;
    const [a, b] = mirrored ? [next, i] : [i, next];
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geometry = dynamicGeometry(position, uv, index, false);
  const normal = geometry.attributes.normal as BufferAttribute;
  for (let i = 0; i < count; i++) {
    const angle = (2 * Math.PI * ((i >> 1) % HOLE_SIDES)) / HOLE_SIDES;
    normal.setXYZ(i, mirrored ? Math.cos(angle) : -Math.cos(angle), 0, -Math.sin(angle));
  }
  return geometry;
}

export function dynamicGeometry(
  position: Float32Array,
  uv: Float32Array,
  index: number[],
  coloured: boolean,
): BufferGeometry {
  const geometry = new BufferGeometry();
  const add = (name: string, array: Float32Array, size: number) =>
    geometry.setAttribute(name, new BufferAttribute(array, size).setUsage(DynamicDrawUsage));
  add('position', position, 3);
  add('normal', new Float32Array(position.length), 3);
  add('uv', uv, 2);
  if (coloured) add('color', new Float32Array(position.length), 3);
  geometry.setIndex(index);
  return geometry;
}
