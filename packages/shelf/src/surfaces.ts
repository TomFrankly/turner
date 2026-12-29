import type { BookcaseSpec } from '@turner/core';
import {
  Color,
  ImageLoader,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector2,
  Vector4,
} from 'three';
import { measure } from './joinery.ts';
import { NOISE } from '@turner/scene';

const WALNUT = {
  color: new URL('../assets/walnut-color.webp', import.meta.url).href,
  normal: new URL('../assets/walnut-normal.webp', import.meta.url).href,
};
const FLOOR = {
  color: new URL('../assets/floor-color.webp', import.meta.url).href,
  normal: new URL('../assets/floor-normal.webp', import.meta.url).href,
};
/** Side of the photographed floor, cm. */
const FLOOR_SIZE = 170;

async function apply(material: MeshStandardMaterial, urls: typeof WALNUT): Promise<void> {
  const loader = new TextureLoader();
  const load = async (url: string): Promise<Texture> => {
    const texture = await loader.loadAsync(url);
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = 8;
    return texture;
  };
  const [map, normalMap] = await Promise.all([load(urls.color), load(urls.normal)]);
  map.colorSpace = SRGBColorSpace;
  Object.assign(material, { map, normalMap, needsUpdate: true });
}

/** Has the photographs of the wood fetched before there is any furniture. The browser keeps them. */
export function fetchWood(): Promise<unknown> {
  return Promise.all(Object.values(WALNUT).map((url) => new ImageLoader().loadAsync(url)));
}

const MAX_SHELVES = 12;

/** Oiled walnut. The same material serves the bookcases, which are instanced, and their trim. */
export class Walnut extends MeshStandardMaterial {
  private readonly interior = {
    /** Half-width between the sides, depth, number of shelves; all zero for pieces with no inside. */
    recess: { value: new Vector4() },
    floors: { value: new Float32Array(MAX_SHELVES) },
    ceilings: { value: new Float32Array(MAX_SHELVES) },
  };

  constructor(spec?: BookcaseSpec) {
    super({
      color: new Color(0.3, 0.185, 0.115),
      roughness: 0.52,
      normalScale: new Vector2(0.9, 0.9),
    });
    if (spec) this.fit(spec);
    this.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.interior);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float tone;
          varying float vTone;
          varying vec3 vPlace;
          varying vec3 vFacing;`,
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          vTone = tone;
          vPlace = position;
          vFacing = normal;
          #ifdef USE_INSTANCING
            // Every bookcase is cut from different boards.
            vec2 cut = fract(instanceMatrix[3].xz * vec2(0.00137, 0.00211) + tone * instanceMatrix[3].xz * 0.0071);
            #ifdef USE_MAP
              vMapUv += cut;
            #endif
            #ifdef USE_NORMALMAP
              vNormalMapUv += cut;
            #endif
            vTone = 0.9 + 0.2 * fract(tone * 7.0 + cut.x * 3.0);
          #endif`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec4 recess;
          uniform float floors[${MAX_SHELVES}];
          uniform float ceilings[${MAX_SHELVES}];
          varying float vTone;
          varying vec3 vPlace;
          varying vec3 vFacing;`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float figure = dot(diffuseColor.rgb, vec3(0.333)) / max(dot(diffuse, vec3(0.333)), 0.001);
          diffuseColor.rgb *= vTone * mix(0.72, 1.25, smoothstep(0.12, 0.42, figure));`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          'float roughnessFactor = roughness + 0.16 * (0.35 - figure);',
        )
        .replace(
          '#include <aomap_fragment>',
          `
          if (recess.z > 0.0 && abs(vPlace.x) < recess.x + 0.3 && vPlace.z > 0.0 && vPlace.z < recess.y) {
            // Inside a shelf light comes only through its front.
            for (int i = 0; i < ${MAX_SHELVES}; i++) {
              if (i >= int(recess.z)) break;
              if (vPlace.y < floors[i] - 0.3 || vPlace.y > ceilings[i] + 0.3) continue;
              float depth = recess.y - vPlace.z;
              float tall = ceilings[i] - floors[i];
              float open = 1.0 / (1.0 + depth * depth / (tall * tall) * 2.6);
              open *= mix(0.45, 1.0, smoothstep(0.0, tall * 0.45, ceilings[i] - vPlace.y));
              open *= mix(0.6, 1.0, smoothstep(0.0, 6.0, recess.x - abs(vPlace.x) + 6.0 * abs(vFacing.x)));
              reflectedLight.indirectDiffuse *= open;
              reflectedLight.indirectSpecular *= open * open;
              break;
            }
          }`,
        );
    };
    this.customProgramCacheKey = () => 'turner-shelf-walnut';
  }

  fit(spec: BookcaseSpec): void {
    const { floors } = measure(spec);
    const { recess, floors: low, ceilings } = this.interior;
    recess.value.set(
      spec.shelfWidth / 2,
      spec.shelfDepth - 0.3,
      Math.min(floors.length, MAX_SHELVES),
      0,
    );
    floors.slice(0, MAX_SHELVES).forEach((floor, i) => {
      low.value[i] = floor;
      ceilings.value[i] = floor + spec.shelfHeights[i]!;
    });
  }

  load(): Promise<void> {
    return apply(this, WALNUT);
  }

  /** Shares another's photographs. */
  match(other: Walnut): void {
    Object.assign(this, { map: other.map, normalMap: other.normalMap, needsUpdate: true });
  }
}

export function brass(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: new Color(0.62, 0.42, 0.19),
    metalness: 1,
    roughness: 0.36,
  });
}

/** Distemper on plaster: a grey-green, a little uneven, as the study's walls are. */
export function plaster(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: new Color(0.27, 0.29, 0.255),
    roughness: 0.93,
  });
  mottle(material, 0.16);
  return material;
}

/** Painted panelling and skirting. */
export function paintedWood(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: new Color(0.235, 0.255, 0.225),
    roughness: 0.6,
  });
  mottle(material, 0.07);
  return material;
}

function mottle(material: MeshStandardMaterial, amount: number): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAt;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vAt;\n${NOISE}`)
      .replace(
        '#include <map_fragment>',
        `vec2 on = vAt.xy + vAt.zz * vec2(1.0, 0.3);
        float uneven = 0.55 * noise(on * 0.021) + 0.3 * noise(on * 0.083 + 5.0) + 0.15 * noise(on * vec2(0.9, 0.35));
        diffuseColor.rgb *= 1.0 + ${amount.toFixed(3)} * 2.0 * (uneven - 0.5);`,
      );
  };
  material.customProgramCacheKey = () => `turner-shelf-mottle-${amount}`;
}

export class Floorboards extends MeshStandardMaterial {
  constructor() {
    super({
      color: new Color(0.42, 0.33, 0.26),
      roughness: 0.55,
      normalScale: new Vector2(0.7, 0.7),
    });
  }

  load(): Promise<void> {
    return apply(this, FLOOR);
  }
}

export { FLOOR_SIZE };
