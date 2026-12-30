import { coilOf, holeAt, notebookBox, notebookDimensions } from '@turner/cover';
import { NOISE } from '@turner/scene';
import type { Pose } from '@turner/shelf';
import {
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  type Texture,
  Vector3,
} from 'three';
import type { Note } from './notes.ts';

const EXAMPLE = notebookDimensions(40);
const { cover: COVER } = notebookBox(EXAMPLE);
const COIL = coilOf(EXAMPLE);
const CORNER = 0.3;
/** Share of a notebook's thickness that one of its covers takes up. */
const BOARD = 0.1;

const enum Part {
  Plastic,
  Front,
  Paper,
}

/**
 * Covers and leaves, one unit thick and centred on x = 0, in the axes of a standing book: the front along +x, the
 * bound edge at z = 0 and the fore-edge toward -z.
 */
function leaves(): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  const { width, height } = COVER;
  const vertex = (p: number[], n: number[], kind: Part) => {
    position.push(...p);
    normal.push(...n);
    uv.push(-p[2]! / width, 1 - p[1]! / height);
    part.push(kind);
    return position.length / 3 - 1;
  };
  const slab = (from: number, to: number, inset: number, radius: number, kinds: [Part, Part]) => {
    const steps = radius ? 4 : 0;
    const outline: { p: [number, number]; n: [number, number] }[] = [];
    const corners: [number, number, number][] = [
      [0, height - inset, 0],
      [-width + inset, height - inset, 1],
      [-width + inset, inset, 2],
      [0, inset, 3],
    ];
    for (const [z, y, quarter] of corners) {
      const [dz, dy] = [z === 0 ? -1 : 1, y > height / 2 ? -1 : 1];
      for (let i = 0; i <= steps; i++) {
        const angle = (quarter + (steps ? i / steps : 0.5)) * (Math.PI / 2);
        const n: [number, number] = [Math.cos(angle), Math.sin(angle)];
        outline.push({
          p: [z + dz * radius + n[0] * radius, y + dy * radius + n[1] * radius],
          n,
        });
      }
    }
    for (const side of [-1, 1]) {
      const x = side > 0 ? to : from;
      const kind = side > 0 ? kinds[1] : kinds[0];
      const ring = outline.map(({ p }) => vertex([x, p[1], p[0]], [side, 0, 0], kind));
      for (let i = 1; i + 1 < ring.length; i++) {
        const [a, b, c] = [ring[0]!, ring[i]!, ring[i + 1]!];
        index.push(...(side > 0 ? [a, c, b] : [a, b, c]));
      }
    }
    const rim = outline.map(({ p, n }) => [
      vertex([from, p[1], p[0]], [0, n[1], n[0]], kinds[0]),
      vertex([to, p[1], p[0]], [0, n[1], n[0]], kinds[0]),
    ]);
    rim.forEach(([a, b], i) => {
      const [c, d] = rim[(i + 1) % rim.length]!;
      index.push(a!, d!, b!, a!, c!, d!);
    });
  };
  slab(-0.5, -0.5 + BOARD, 0, CORNER, [Part.Plastic, Part.Plastic]);
  slab(-0.5 + BOARD, 0.5 - BOARD, 0.1, 0, [Part.Paper, Part.Paper]);
  slab(0.5 - BOARD, 0.5, 0, CORNER, [Part.Plastic, Part.Front]);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('part', new Float32BufferAttribute(part, 1));
  geometry.setIndex(index);
  return geometry;
}

/** Beside a hole a turn leans no more than leaves have room for; it moves on to the next hole underneath. */
const LEAN = (COIL.hole.height / 2 - COIL.wire) / 2;
/** From the front of the coil to where the covers are, rad. */
const FREE = Math.PI / 2 + Math.asin(COVER.thickness / 2 / COIL.radius) + 0.15;

/**
 * A coil of radius 1 about the y axis, each turn of which comes up from underneath, runs through a hole at -z and goes
 * over the front, as that of a `BookObject` does. @param turns from the head; all by default
 */
function coil(turns: number = COIL.holes, around = 12, sides = 5): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const wire = COIL.wire / COIL.radius;
  // Its ends are cut off underneath.
  const cut = 1;
  const steps = turns * around - 2 * cut;
  for (let i = 0; i <= steps; i++) {
    const turn = Math.min(turns - 1, Math.floor((i + cut) / around));
    /** About the axis from the front. */
    const past = ((i + cut) / around - turn) * 2 * Math.PI - Math.PI;
    const [out, across] = [Math.sin(past), Math.cos(past)];
    const far = Math.max(0, (Math.abs(past) - FREE) / (Math.PI - FREE));
    const along = LEAN * Math.min(1, Math.abs(past) / FREE) + (COIL.pitch / 2 - LEAN) * far * far;
    const y = -holeAt(COIL, turn) - Math.sign(past) * along;
    for (let s = 0; s < sides; s++) {
      const round = (s / sides) * 2 * Math.PI;
      const [a, b] = [Math.cos(round), Math.sin(round)];
      const r = 1 + wire * a;
      position.push(across * r, y + COIL.wire * b, out * r);
      normal.push(across * a, b, out * a);
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let s = 0; s < sides; s++) {
      const [a, b] = [i * sides + s, i * sides + ((s + 1) % sides)];
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

/** @param sheltered they hang in a folder, where light comes from above only */
function coverMaterial(sheltered: boolean): MeshStandardMaterial {
  // Matt sheet, as the covers of a `BookObject` are.
  const material = new MeshPhysicalMaterial({ roughness: 0.52, specularIntensity: 0.4 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float part;
        attribute vec4 cell;
        attribute vec2 ink;
        varying float vPart;
        varying vec2 vInk;
        varying vec3 vPlace;
        varying vec2 vCell;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPart = part;
        vInk = ink;
        vPlace = position;
        vCell = cell.xy + uv * cell.zw;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vPart;
        varying vec2 vInk;
        varying vec3 vPlace;
        varying vec2 vCell;
        ${NOISE}`,
      )
      .replace('#include <map_fragment>', '')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        bool paper = vPart > 1.5;
        if (paper) {
          float leaf = noise(vec2(vPlace.x * 46.0, (vPlace.y + vPlace.z) * 0.6));
          diffuseColor.rgb = vec3(0.8, 0.77, 0.7) * (0.72 + 0.34 * leaf);
        }
        #ifdef USE_MAP
          else if (vPart > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(map, vCell).rgb, vInk.x);
        #endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = paper ? 0.95 : roughness;',
      );
    if (!sheltered) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `reflectedLight.directDiffuse *= vInk.y;
        reflectedLight.directSpecular *= vInk.y;`,
      );
      return;
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <aomap_fragment>',
      `float open = mix(0.12, 1.0, smoothstep(${(COVER.height - 7).toFixed(1)}, ${(COVER.height + 0.6).toFixed(1)}, vPlace.y));
      reflectedLight.indirectDiffuse *= open;
      reflectedLight.indirectSpecular *= open * open;`,
    );
  };
  material.customProgramCacheKey = () => `turner-cabinet-notebook-${sheltered}`;
  return material;
}

const matrix = new Matrix4();
const local = new Matrix4();
const scale = new Vector3();
const at = new Vector3();
const color = new Color();
const none = new Quaternion();
const NOWHERE = new Matrix4().makeScale(0, 0, 0);

/** Many spiral-bound notebooks: in folders, where little more than their upper edges shows, or face to face. */
export class Notebooks extends Group {
  readonly materials: MeshStandardMaterial[];
  private readonly covers: InstancedMesh;
  private readonly coils: InstancedMesh;
  private readonly cells: InstancedBufferAttribute;
  private readonly inks: InstancedBufferAttribute;

  constructor(
    readonly capacity: number,
    sheltered: boolean,
  ) {
    super();
    const geometry = leaves();
    this.cells = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.inks = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    geometry.setAttribute('cell', this.cells);
    geometry.setAttribute('ink', this.inks);
    const plastic = coverMaterial(sheltered);
    const wire = new MeshStandardMaterial({ roughness: 0.52 });
    this.materials = [plastic, wire];
    this.covers = new InstancedMesh(geometry, plastic, capacity);
    this.coils = new InstancedMesh(sheltered ? coil(4, 10, 4) : coil(), wire, capacity);
    for (const mesh of [this.covers, this.coils]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.setColorAt(0, color.set('#fff'));
      mesh.count = 0;
      mesh.castShadow = mesh.receiveShadow = true;
      // They move about, and the few that there are are in view.
      mesh.frustumCulled = false;
      this.add(mesh);
    }
  }

  /** The pictures that `ink` speaks of. */
  set sheet(texture: Texture) {
    const [plastic] = this.materials;
    plastic!.map = texture;
    plastic!.needsUpdate = true;
  }

  set count(count: number) {
    this.covers.count = this.coils.count = count;
  }

  get count(): number {
    return this.covers.count;
  }

  /** @param pose axes of a standing book, as in `@turner/shelf`; the origin is the middle of the foot, coil included */
  place(index: number, { position, quaternion }: Pose, { box, radius }: Note): void {
    matrix.compose(position, quaternion, scale.set(1, 1, 1));
    const { cover, axis, boundX, thickness, height } = box;
    local.compose(at.set(0, 0, -boundX), none, scale.set(cover.thickness, 1, 1));
    this.covers.setMatrixAt(index, local.premultiply(matrix));
    local.compose(
      at.set(axis.y - thickness / 2, height / 2, -axis.x),
      none,
      scale.set(radius, 1, radius),
    );
    this.coils.setMatrixAt(index, local.premultiply(matrix));
    this.covers.instanceMatrix.needsUpdate = this.coils.instanceMatrix.needsUpdate = true;
  }

  hide(index: number): void {
    for (const mesh of [this.covers, this.coils]) {
      mesh.setMatrixAt(index, NOWHERE);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dress(index: number, { design }: Note): void {
    this.covers.setColorAt(index, color.set(design.plastic));
    this.coils.setColorAt(index, color.set(design.coil));
    this.covers.instanceColor!.needsUpdate = this.coils.instanceColor!.needsUpdate = true;
  }

  /**
   * @param cell origin and size in the sheet
   * @param ink 0 bare plastic, 1 the picture
   * @param light share of the sun that reaches it past the reader
   */
  print(index: number, cell: ArrayLike<number>, ink: number, light: number): void {
    for (let i = 0; i < 4; i++) this.cells.array[index * 4 + i] = cell[i]!;
    this.inks.setXY(index, ink, light);
    this.cells.needsUpdate = this.inks.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of [this.covers, this.coils]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    for (const material of this.materials) material.dispose();
  }
}
