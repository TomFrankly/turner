import {
  Color,
  type ColorSpace,
  DataTexture,
  ImageBitmapLoader,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  MeshPhysicalMaterial,
  MirroredRepeatWrapping,
  NoColorSpace,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { NOISE } from './glsl.ts';
import { LAMP_ROOM, type LampRoom } from './lamp-room.ts';

const PICTURES = {
  large: new URL('../assets/desk-walnut.webp', import.meta.url).href,
  small: new URL('../assets/desk-walnut-small.webp', import.meta.url).href,
  pores: new URL('../assets/desk-pores.webp', import.meta.url).href,
};
/** What the pictures show, cm. Beyond it the figure is mirrored, as in matched veneers. */
export const FIGURE = { width: 80, height: 40 };
const PORES = 20;
/** Seconds in which the figure appears if it comes late. */
const DEVELOPING = 0.7;

export interface DeskWoodOptions {
  /** What stands on it: seen in the varnish, and its foot shuts light out where it stands. */
  room: LampRoom;
  /** For large screens: a picture of twice the size each way, and a coat of varnish with highlights of its own. */
  fine: boolean;
}

/**
 * Walnut, stained dark and varnished to a satin sheen. Geometry gives `uv` in units of 100 cm, with x along the grain, and
 * `tone`, how much lighter or darker a board is than others.
 */
export class DeskWood extends MeshPhysicalMaterial {
  readonly #fine: boolean;
  /** 0 while there is nothing but the colour of the stain. */
  readonly #figured = { value: 0 };
  readonly #pores = { value: plain(RedFormat) as Texture };
  #loaded = false;

  constructor({ room, fine }: DeskWoodOptions) {
    super({ color: new Color(0.118, 0.066, 0.039), roughness: 0.5, map: plain(RGBAFormat) });
    if (fine) this.setValues({ clearcoat: 0.85, clearcoatRoughness: 0.2 });
    this.#fine = fine;
    // Given before the first picture, or there would be another program for it.
    frame(this.map!);
    this.onBeforeCompile = (shader) => this.#compile(shader, room);
    this.customProgramCacheKey = () => 'turner-desk-wood';
  }

  /** Fetches the pictures of the wood. Until they are there it has only its colour, out of which they then appear. */
  async load(): Promise<void> {
    const [figure, pores] = await Promise.all([
      picture(this.#fine ? PICTURES.large : PICTURES.small, SRGBColorSpace),
      picture(PICTURES.pores, NoColorSpace),
    ]);
    frame(figure);
    figure.anisotropy = this.#fine ? 16 : 4;
    pores.wrapS = pores.wrapT = RepeatWrapping;
    pores.format = RedFormat;
    pores.anisotropy = this.#fine ? 8 : 4;
    this.map!.dispose();
    this.#pores.value.dispose();
    this.map = figure;
    this.#pores.value = pores;
    this.#loaded = true;
  }

  /** Whether the pictures have come, but do not show yet. */
  get isDeveloping(): boolean {
    return this.#loaded && this.#figured.value < 1;
  }

  /** True while there is something new to see. */
  step(dt: number): boolean {
    if (!this.isDeveloping) return false;
    this.#figured.value = MathUtils.clamp(this.#figured.value + dt / DEVELOPING, 0, 1);
    return true;
  }

  override dispose(): void {
    this.map?.dispose();
    this.#pores.value.dispose();
    super.dispose();
  }

  #compile(shader: WebGLProgramParametersWithUniforms, room: LampRoom): void {
    Object.assign(shader.uniforms, room.uniforms, {
      pores: this.#pores,
      figured: this.#figured,
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform mat4 toLamp;
        attribute float tone;
        varying float vTone;
        varying vec2 vOn;
        varying vec3 vLamp;
        varying vec3 vEye;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vTone = tone;
        vOn = uv * 100.0;
        vLamp = (toLamp * modelMatrix * vec4(transformed, 1.0)).xyz;
        vEye = (toLamp * vec4(cameraPosition, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D pores;
        uniform float figured;
        varying float vTone;
        varying vec2 vOn;
        varying vec3 vLamp;
        varying vec3 vEye;
        ${NOISE}
        ${LAMP_ROOM}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        // The mirrored figure is bent a little, each time in another way.
        vec2 bent = vMapUv + vec2(0.0, 0.03 * (noise(vOn * vec2(0.021, 0.03)) - 0.5));
        vec3 figure = mix(vec3(0.42, 0.23, 0.12), texture2D(map, bent).rgb, figured);
        vec2 at = vOn / ${PORES.toFixed(1)};
        const float TEXEL = 1.0 / 1024.0;
        float relief = texture2D(pores, at).r;
        vec2 slope = figured * vec2(
          texture2D(pores, at + vec2(1.5 * TEXEL, 0.0)).r - texture2D(pores, at - vec2(1.5 * TEXEL, 0.0)).r,
          texture2D(pores, at + vec2(0.0, TEXEL)).r - texture2D(pores, at - vec2(0.0, TEXEL)).r);
        float open = figured * (relief - 0.588);
        float light = dot(figure, vec3(0.3, 0.55, 0.15));
        // Stain sinks into what is dark already, and into the pores.
        diffuseColor.rgb *= mix(vec3(0.25), mix(vec3(light), figure, 0.75), 0.84) / 0.27 * mix(0.95, 1.05, smoothstep(0.08, 0.35, light));
        diffuseColor.rgb *= vTone * (0.86 + 0.28 * noise(vOn * vec2(0.013, 0.07) + 4.0));
        diffuseColor.rgb *= clamp(1.0 + 1.9 * open, 0.35, 1.3);
        // Worn and polished by hands and sleeves, here more and there less.
        float worn = noise(vOn * vec2(0.055, 0.09) + 31.0) * 0.65 + noise(vOn * vec2(0.4, 0.5)) * 0.35;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = clamp(roughness + 0.10 * (0.3 - light) - 0.9 * open + 0.10 * (worn - 0.5), 0.2, 1.0);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
        vec2 ux = dFdx(vOn), uy = dFdy(vOn);
        vec3 r1 = cross(py, normal), r2 = cross(normal, px);
        vec3 tangent = r1 * ux.x + r2 * uy.x, bitangent = r1 * ux.y + r2 * uy.y;
        float scale = inversesqrt(max(max(dot(tangent, tangent), dot(bitangent, bitangent)), 1e-12)) * faceDirection;
        vec3 tilt = (slope.x * tangent + slope.y * bitangent) * scale;
        vec3 smoothNormal = normal;
        normal = normalize(normal - 0.55 * tilt);`,
      )
      .replace(
        '#include <clearcoat_normal_fragment_maps>',
        /* glsl */ `
        #ifdef USE_CLEARCOAT
          // The varnish has filled the pores but for a trace of them, and lies in very shallow waves.
          vec2 wave = vec2(noise(vOn * vec2(0.35, 0.8)), noise(vOn * vec2(0.4, 0.9) + 7.0)) - 0.5;
          vec3 waves = (wave.x * tangent + wave.y * bitangent) * scale;
          clearcoatNormal = normalize(smoothNormal - 0.16 * tilt + 0.012 * waves);
        #endif`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoatRoughness = clamp(material.clearcoatRoughness + 0.16 * (worn - 0.5) - 0.45 * open, 0.06, 0.6);
        #endif`,
      )
      .replace(
        '#include <aomap_fragment>',
        /* glsl */ `
        // The lit shade in the varnish. The rougher the coat, the wider it spreads.
        #ifdef USE_CLEARCOAT
          vec3 coat = clearcoatNormal;
          float gloss = material.clearcoatRoughness;
        #else
          vec3 coat = normalize(smoothNormal - 0.16 * tilt);
          float gloss = 0.24;
        #endif
        vec3 up = normalize(mat3(toLamp) * transformDirectionByInverseViewMatrix(coat, viewMatrix));
        vec3 toEye = normalize(vEye - vLamp);
        vec4 above = shadeFromBelow(vLamp, reflect(-toEye, up), 1.5 * gloss * gloss + 0.02);
        float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(up, toEye), 0.0, 1.0), 5.0);
        // The foot keeps light away from the wood around it.
        vec2 foot = (vLamp.xz - vec2(0.0, -4.6)) / vec2(9.4, 7.56);
        float from = (length(foot) - 1.0) * 8.4;
        float shut = abs(vLamp.y) < 1.0 ? exp(-max(from, 0.0) * 0.75) : 0.0;
        reflectedLight.indirectDiffuse *= 1.0 - 0.8 * shut;
        reflectedLight.directDiffuse *= 1.0 - 0.45 * shut;
        reflectedLight.indirectSpecular *= 1.0 - 0.6 * shut;
        // The light on the desk comes from a wide shade, and its mirror image is the one above, not a point's.
        reflectedLight.directSpecular *= 0.35;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= 0.12;
        #endif
        reflectedLight.directSpecular += 1.5 * above.rgb * above.a * fresnel * (1.0 - 0.7 * shut);
        // Light that has gone through the green glass, on the wood behind it.
        vec2 beside = (vLamp.xz - vec2(0.0, 3.2)) / vec2(20.0, 15.0);
        reflectedLight.directDiffuse += diffuseColor.rgb * burning * vec3(0.03, 0.12, 0.06) * exp(-dot(beside, beside));`,
      );
  }
}

/** Of a single colour, until the picture comes. */
function plain(format: typeof RedFormat | typeof RGBAFormat): DataTexture {
  const data = format === RedFormat ? [150] : [174, 132, 97, 255];
  const texture = new DataTexture(new Uint8Array(data), 1, 1, format);
  if (format === RGBAFormat) texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function frame(texture: Texture): void {
  texture.wrapS = texture.wrapT = MirroredRepeatWrapping;
  texture.repeat.set(100 / FIGURE.width, 100 / FIGURE.height);
}

/** Decoded away from the main thread. */
async function picture(url: string, colorSpace: ColorSpace): Promise<Texture> {
  const loader = new ImageBitmapLoader();
  loader.setOptions({
    imageOrientation: 'flipY',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  const texture = new Texture(await loader.loadAsync(url));
  texture.flipY = false;
  texture.colorSpace = colorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
