import type { BookDimensions } from '@turner/core';
import { coilOf, isNotebook, type Coil } from '@turner/cover/notebook-size';
import {
  Color,
  DataTexture,
  DoubleSide,
  FrontSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshDepthMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBADepthPacking,
  SRGBColorSpace,
  Vector2,
  type Side,
  type Texture,
} from 'three';

/** Paper colour assumed until the first page has been drawn. */
export const DEFAULT_PAPER = '#f1e8d6';

/** Repeatable pseudo-random numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dataTexture(data: Uint8Array, width: number, height: number, srgb: boolean): DataTexture {
  const texture = new DataTexture(data, width, height);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}

/** Tangent-space normals of a tiling height field. */
function* normalTexture(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number,
): Generator<undefined, DataTexture> {
  const data = new Uint8Array(width * height * 4);
  const at = (x: number, y: number) =>
    heights[((y + height) % height) * width + ((x + width) % width)]!;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const scale = 127.5 / Math.hypot(dx, dy, 1);
      const o = (y * width + x) * 4;
      data[o] = 127.5 + dx * scale;
      data[o + 1] = 127.5 + dy * scale;
      data[o + 2] = 127.5 + scale;
      data[o + 3] = 255;
    }
    if (y % 32 === 0) yield;
  }
  return dataTexture(data, width, height, false);
}

/** A copy that shares the pixels, in memory and on the graphics card. */
export function shareTexture<T extends Texture>(texture: T): T {
  const { version } = texture.source;
  const copy = texture.clone();
  // Cloning declares the pixels changed, and they would be sent again.
  texture.source.version = version;
  return copy;
}

/** Makes something once: a little at a time with `prepare`, or what is left of it when first asked for. */
function once<T>(make: () => Generator<undefined, T>) {
  let made: { value: T } | undefined;
  let work: Generator<undefined, T> | undefined;
  function* prepare(): Generator<undefined, T> {
    while (!made) {
      const { done, value } = (work ??= make()).next();
      if (done) made = { value };
      else yield;
    }
    return made.value;
  }
  const get = (): T => {
    for (const _ of prepare());
    return made!.value;
  };
  return { get, prepare };
}

/** Matted fibres: many short, faint, randomly laid strokes. */
const fibres = once(function* () {
  const size = 256;
  const random = mulberry32(11);
  const heights = new Float32Array(size * size);
  for (let i = 0; i < 5200; i++) {
    let x = random() * size;
    let y = random() * size;
    let angle = random() * Math.PI * 2;
    const level = random() - 0.5;
    const length = 8 + random() * 26;
    for (let s = 0; s < length; s++) {
      const k = (Math.floor(y) & (size - 1)) * size + (Math.floor(x) & (size - 1));
      heights[k] = heights[k]! + level * 0.35;
      angle += (random() - 0.5) * 0.35;
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
    if (i % 1000 === 0) yield;
  }
  return yield* normalTexture(heights, size, size, 0.9);
});
/** At the scale of a page. */
export function paperFibres(): Texture {
  const texture = shareTexture(fibres.get());
  texture.repeat.set(5, 7.5);
  return texture;
}

/** Plain-weave book cloth. */
const cloth = once(function* () {
  const size = 128;
  const threads = 16;
  const random = mulberry32(5);
  const slub = Array.from({ length: threads * 2 }, () => 0.75 + random() * 0.5);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * threads;
      const v = (y / size) * threads;
      const over = (Math.floor(u) + Math.floor(v)) % 2 === 0;
      const across = Math.abs(Math.sin(Math.PI * u)) * slub[Math.floor(u)]!;
      const along = Math.abs(Math.sin(Math.PI * v)) * slub[threads + Math.floor(v)]!;
      heights[y * size + x] = over ? across : along;
    }
  }
  yield;
  return yield* normalTexture(heights, size, size, 1.4);
});
export const clothNormals = () => shareTexture(cloth.get());

/** Leaves shown by one repeat of the edge texture. */
export const EDGE_LEAVES = 64;

/** Cut edges of the leaves, stacked along v. Each leaf differs a little in shade and trim. */
export function leafEdgeTextures(): { map: Texture; normalMap: Texture } {
  const { map, normalMap } = edges.get();
  return { map: shareTexture(map), normalMap: shareTexture(normalMap) };
}

const edges = once(function* () {
  const width = 128;
  const perLeaf = 8;
  const height = EDGE_LEAVES * perLeaf;
  const random = mulberry32(23);
  const colour = new Uint8Array(width * height * 4);
  const heights = new Float32Array(width * height);
  for (let leaf = 0; leaf < EDGE_LEAVES; leaf++) {
    // Sections of 16 leaves are folded and sewn together, which leaves a faint rhythm in the block.
    const section = leaf % 16 === 0 ? 0.9 : 1;
    const shade = (0.93 + random() * 0.07) * section;
    const proud = random();
    const phase = random() * Math.PI * 2;
    for (let row = 0; row < perLeaf; row++) {
      const profile = Math.sin((Math.PI * (row + 0.5)) / perLeaf);
      for (let x = 0; x < width; x++) {
        const waviness = 0.015 * Math.sin((x / width) * Math.PI * 4 + phase);
        const grain = (random() - 0.5) * 0.05;
        const value = shade * (0.8 + 0.2 * profile ** 0.6) + waviness + grain;
        const o = (leaf * perLeaf + row) * width + x;
        const byte = Math.max(0, Math.min(255, value * 255));
        colour[o * 4] = byte;
        colour[o * 4 + 1] = byte * 0.985;
        colour[o * 4 + 2] = byte * 0.955;
        colour[o * 4 + 3] = 255;
        heights[o] = profile * 0.6 + proud * 0.8;
      }
    }
    if (leaf % 8 === 0) yield;
  }
  return {
    map: dataTexture(colour, width, height, true),
    normalMap: yield* normalTexture(heights, width, height, 0.8),
  };
});

/** Paints the textures that all books have in common. */
export function* prepareMaterials(): Generator<undefined, void> {
  for (const { prepare } of [fibres, cloth, edges]) yield* prepare();
}

/** For what is too thick to let light through. */
export const solidShadow = (): MeshDepthMaterial => shadowMaterial(0.05);

/** Two-colour striped silk of a headband. */
export function headbandTexture(cloth: string): DataTexture {
  const width = 64;
  const data = new Uint8Array(width * 4 * 4);
  const silk = new Color(cloth).lerp(new Color('#7c2a22'), 0.35);
  const cream = new Color('#eadfc4');
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < width; x++) {
      const c = Math.floor(x / 8) % 2 === 0 ? silk : cream;
      const shade = 0.6 + 0.4 * Math.abs(Math.sin((Math.PI * (x + 0.5)) / 8));
      const hex = c.clone().multiplyScalar(shade).getHex(SRGBColorSpace);
      data.set([hex >> 16, (hex >> 8) & 255, hex & 255, 255], (y * width + x) * 4);
    }
  }
  return dataTexture(data, width, 4, true);
}

/**
 * Reads a page image. Averaging in linear light thins dark strokes as a page recedes; this restores
 * their weight, much as ink spreads in real paper, and leaves the bare ground as it is.
 */
const INK = /* glsl */ `
uniform vec3 ground;
vec3 ink( sampler2D page, vec2 at ) {
  vec3 cover = min( texture2D( page, at, - 0.5 ).rgb / max( ground, vec3( 1e-3 ) ), vec3( 1.0 ) );
  return ground * pow( cover, vec3( 1.45 ) );
}`;

/** The holes punched for a coil, in a page of `width` by `height` cm. */
export interface Punched {
  coil: Coil;
  width: number;
  height: number;
  /** The spine is at the right-hand edge of the texture. */
  mirrored?: boolean;
}

/** The holes in the pages of a notebook; other books have none. */
export const punchedFor = (d: BookDimensions, mirrored = false): Punched | undefined =>
  isNotebook(d)
    ? { coil: coilOf(d), width: d.pageWidth, height: d.pageHeight, mirrored }
    : undefined;

/** Leaves the holes out. Their rims are a little darker, which also softens the jagged outline. */
function punch({ coil, width, height, mirrored }: Punched): string {
  const n = (value: number) => value.toFixed(5);
  const { hole, pitch, holes, inset } = coil;
  return /* glsl */ `
  float inward = ( ${mirrored ? '1.0 - vMapUv.x' : 'vMapUv.x'} ) * ${n(width)};
  if ( inward < ${n(inset + hole.width)} ) {
    float along = ( vMapUv.y - 0.5 ) * ${n(height)};
    float nearest = clamp( floor( along / ${n(pitch)} + ${n(holes / 2)} ), 0.0, ${n(holes - 1)} );
    along -= ( nearest - ${n((holes - 1) / 2)} ) * ${n(pitch)};
    float rim = length( vec2( ( inward - ${n(inset)} ) / ${n(hole.width / 2)}, along / ${n(hole.height / 2)} ) );
    if ( rim < 1.0 ) discard;
    diffuseColor.rgb *= mix( 0.62, 1.0, smoothstep( 1.0, 1.16, rim ) );
  }`;
}

/**
 * Uncoated paper. With a `back` texture it is one leaf seen from either side: the front face shows
 * `map`, the back face `back` mirrored, light passes through, and with it the print on the far side.
 */
export class PaperMaterial extends MeshStandardMaterial {
  private readonly back = { value: null as Texture | null };
  /** Share of the light falling on the far side that comes through. 100 gsm stock passes about a fifth. */
  private readonly transmittance = { value: 0.22 };

  private readonly punched: string;

  constructor(options: {
    map: Texture;
    normalMap: Texture;
    ground: Color;
    back?: Texture;
    punched?: Punched | undefined;
  }) {
    super({
      map: options.map,
      normalMap: options.normalMap,
      normalScale: new Vector2(0.22, 0.22),
      roughness: 0.94,
      metalness: 0,
      vertexColors: true,
      side: options.back ? DoubleSide : FrontSide,
    });
    this.punched = options.punched ? punch(options.punched) : '';
    if (options.back) {
      this.back.value = options.back;
      this.defines = { ...this.defines, LEAF: '' };
    }
    this.onBeforeCompile = (shader) => {
      shader.uniforms.ground = { value: options.ground };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\n${INK}`)
        .replace(
          '#include <map_fragment>',
          `diffuseColor.rgb *= ink( map, vMapUv );\n${this.punched}`,
        );
      if (!this.back.value) return;
      shader.uniforms.backMap = this.back;
      shader.uniforms.transmittance = this.transmittance;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          INK,
          `${INK}
          uniform sampler2D backMap;
          uniform float transmittance;
          vec3 leafThrough;`,
        )
        .replace(
          'diffuseColor.rgb *= ink( map, vMapUv );',
          `vec3 frontInk = ink( map, vMapUv );
          vec3 backInk = ink( backMap, vec2( 1.0 - vMapUv.x, vMapUv.y ) );
          vec3 nearSide = gl_FrontFacing ? frontInk : backInk;
          vec3 farSide = gl_FrontFacing ? backInk : frontInk;
          // Fibres scatter the light on its way, so print on the far side arrives faint.
          leafThrough = nearSide * mix( ground, farSide, 0.55 ) * vec3( 1.0, 0.86, 0.66 ) * transmittance;
          diffuseColor.rgb *= nearSide * mix( vec3( 1.0 ), farSide, 0.04 );`,
        )
        .replace(
          '#include <lights_physical_pars_fragment>',
          `#include <lights_physical_pars_fragment>
          void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
            RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
            reflectedLight.directDiffuse += saturate( - dot( geometryNormal, directLight.direction ) ) * directLight.color * leafThrough * RECIPROCAL_PI;
          }
          #undef RE_Direct
          #define RE_Direct RE_Direct_Leaf`,
        );
    };
  }

  setMaps(front: Texture, back?: Texture): void {
    this.map = front;
    if (back) this.back.value = back;
  }

  override customProgramCacheKey(): string {
    return (this.defines?.LEAF === undefined ? 'turner-paper' : 'turner-leaf') + this.punched;
  }
}

export interface CoverMaterials {
  cloth: MeshStandardMaterial;
  endpaper: MeshStandardMaterial;
  jacketPaper: MeshPhysicalMaterial;
}

export function printedJacket(map: Texture | null, fibres: Texture): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    map,
    color: map ? '#ffffff' : '#f3efe6',
    normalMap: fibres,
    normalScale: new Vector2(0.05, 0.05),
    roughness: 0.52,
    // Satin lamination.
    clearcoat: map ? 0.35 : 0.1,
    clearcoatRoughness: 0.38,
    side: DoubleSide,
  });
}

/**
 * Depth pass that pushes surfaces `distance` cm away from the light, so that nothing shadows itself
 * and, for a single leaf, so that light reaching its far side is still counted there.
 */
export function shadowMaterial(distance: number, side: Side = DoubleSide): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      mvPosition.z -= ${distance.toFixed(3)};
      gl_Position = projectionMatrix * mvPosition;`,
    );
  };
  material.customProgramCacheKey = () => `turner-shadow-${distance.toFixed(3)}`;
  return material;
}
