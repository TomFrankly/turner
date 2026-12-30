import { Matrix4, type MeshStandardMaterial, type WebGLProgramParametersWithUniforms } from 'three';
import { NOISE } from './glsl.ts';

/** The opening of the shade, in the space of the lamp, cm: its height, half its length and width, and its middle. */
export const OPENING = { y: 28.6, half: 12.6, radius: 6.5, z: 3.2 };

/**
 * What a banker's lamp, and what lies in its light, sees around it: a dim, warm room with three tall windows, two
 * small lamps in the evening, a desk in the light of the lamp, and the lit shade from below. It is worked out where it
 * is needed rather than kept in a picture, so that reflections are sharp at any size and take no memory.
 */
export class LampRoom {
  readonly uniforms = {
    /** From the world to the space of the lamp. */
    toLamp: { value: new Matrix4() },
    /** Of the lamp, 0 to 1. */
    burning: { value: 0 },
    /** Through the windows, 0 to 1. */
    daylight: { value: 1 },
  };

  get daylight(): number {
    return this.uniforms.daylight.value;
  }

  set daylight(level: number) {
    this.uniforms.daylight.value = level;
  }
}

const number = (value: number) => value.toFixed(3);

/** `at` and `dir` are in the space of the lamp; `blur` is the tangent of half the angle that a reflection spreads over. */
export const LAMP_ROOM = /* glsl */ `
  uniform mat4 toLamp;
  uniform float burning;
  uniform float daylight;

  float within(vec2 p, vec2 size, float corner, float soft) {
    vec2 q = abs(p) - size + corner;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
    return smoothstep(soft, -soft, d);
  }

  /** The lit inside of the shade, and in w how much of the view it fills. */
  vec4 shadeFromBelow(vec3 at, vec3 dir, float blur) {
    float rise = ${number(OPENING.y)} - at.y;
    if (rise < 0.0 || dir.y < 0.02) return vec4(0.0);
    float far = rise / dir.y;
    vec2 p = at.xz + dir.xz * far - vec2(0.0, ${number(OPENING.z)});
    float soft = 0.25 + blur * far;
    float cover = within(p, vec2(${number(OPENING.half)}, ${number(OPENING.radius)}), 5.0, soft);
    // Blurred beyond its own size it grows fainter instead of wider.
    cover *= smoothstep(0.02, 0.2, dir.y) * min(1.0, 9.0 / soft);
    float bulb = exp(-dot(p * vec2(0.12, 0.3), p * vec2(0.12, 0.3)) / (1.0 + soft * 0.1));
    return vec4(burning * (vec3(0.6, 0.42, 0.22) + vec3(1.0, 0.74, 0.4) * bulb) + daylight * 0.12, cover);
  }

  vec3 roomAround(vec3 at, vec3 dir, float blur) {
    float dusk = 1.0 - daylight;
    vec3 seen;
    if (dir.y < 0.0) {
      // The desk: walnut in the light of the lamp, and paper on it.
      vec2 on = at.xz + dir.xz * min(max(at.y, 0.0) / max(-dir.y, 0.02), 160.0);
      vec2 lit = (on - vec2(4.0, 26.0)) / 34.0;
      float pool = burning / (1.0 + 2.2 * dot(lit, lit) + 1.5 * pow(dot(lit, lit), 2.0));
      seen = vec3(0.16, 0.07, 0.03) * (0.45 * daylight + 0.03 + 1.5 * pool);
      float soft = 1.0 + blur * 40.0;
      seen = mix(seen, vec3(0.8, 0.7, 0.52) * (0.4 * daylight + 0.02 + 0.8 * pool), 0.8 * within(on - vec2(4.0, 40.0), vec2(20.0, 24.0), 1.0, soft));
      vec3 beyond = vec3(0.085, 0.07, 0.053) * daylight + vec3(0.007, 0.005, 0.0035) + burning * vec3(0.08, 0.052, 0.029);
      seen = mix(beyond, seen, smoothstep(0.0, -0.18, dir.y));
    } else {
      vec3 high = vec3(0.17, 0.15, 0.125) * daylight + vec3(0.012, 0.009, 0.007) + burning * vec3(0.13, 0.098, 0.062);
      vec3 low = vec3(0.085, 0.07, 0.053) * daylight + vec3(0.007, 0.005, 0.0035) + burning * vec3(0.08, 0.052, 0.029);
      seen = mix(low, high, smoothstep(0.1, 0.9, dir.y));
    }
    // Three tall windows side by side, each of two by four panes, on the left behind the reader.
    const vec3 AHEAD = vec3(-0.35, 0.0, -0.937);
    float ahead = dot(dir, AHEAD);
    vec2 p = vec2(dot(dir, vec3(-AHEAD.z, 0.0, AHEAD.x)), dir.y) / max(ahead, 0.04);
    float pixel = 0.7 * max(length(dFdx(p)), length(dFdy(p)));
    if (ahead > 0.04) {
      float soft = max(0.006 + blur * (1.0 + dot(p, p)), pixel);
      float which = clamp(floor(p.x / 1.05 + 0.5), -1.0, 1.0);
      vec2 q = vec2(p.x - which * 1.05, p.y - 1.25);
      float open = within(q, vec2(0.38, 0.95), 0.01, soft) * smoothstep(0.05, 0.25, ahead) * min(1.0, 0.7 / soft);
      vec2 pane = abs(fract(q / vec2(0.38, 0.475)) - 0.5) * vec2(0.38, 0.475);
      vec2 clear = smoothstep(vec2(-soft), vec2(soft), vec2(0.19, 0.2375) - 0.017 - pane);
      open *= mix(clear.x * clear.y, 0.84, smoothstep(0.02, 0.16, soft));
      vec3 sky = mix(vec3(2.6, 2.5, 2.25), vec3(4.6, 4.7, 4.9), smoothstep(-0.9, 0.8, q.y));
      seen = mix(seen, sky * daylight + vec3(0.045, 0.075, 0.16) * dusk, open);
    }
    // Lamps on the far wall, lit in the evening.
    float glow = 0.0;
    float wide = 0.0016 + blur * blur;
    glow += exp((dot(dir, normalize(vec3(0.75, 0.62, 0.55))) - 1.0) / wide);
    glow += exp((dot(dir, normalize(vec3(-0.25, 0.7, 0.8))) - 1.0) / wide);
    seen += vec3(5.0, 2.9, 1.35) * (0.08 + dusk) * glow * min(1.0, 0.004 / wide + 0.05);
    return seen;
  }

  vec3 irradianceAround(vec3 n) {
    vec3 above = vec3(0.42, 0.4, 0.37) * daylight + vec3(0.02, 0.015, 0.011) + burning * vec3(0.05, 0.036, 0.022);
    vec3 below = vec3(0.09, 0.05, 0.028) * daylight + burning * vec3(0.3, 0.17, 0.08);
    float window = max(0.0, dot(n, vec3(-0.27, 0.62, -0.73)));
    return PI * (mix(below, above, 0.5 + 0.5 * n.y) + vec3(0.5, 0.49, 0.46) * daylight * window * window);
  }
`;

export interface Finish {
  /** Tells apart the programs of different materials. */
  name: string;
  uniforms?: Record<string, { value: unknown }>;
  /** Declarations. */
  vertex?: string;
  /** Statements at the end of the vertex shader's part for positions. */
  place?: string;
  /** Declarations. */
  fragment?: string;
  /** May change `diffuseColor`, and `grain`, which is added to the roughness. */
  color?: string;
  /** May change `normalLamp`, the normal in the space of the lamp. */
  bend?: string;
  /** May change `mirrored`, what is reflected, and `reflectedLight` when all light has been added up. */
  mirror?: string;
  light?: string;
}

/**
 * Has a material reflect the room of the lamp instead of the scene's surroundings. In what `finish` adds, `vLamp` is the
 * place and `towards` the direction of the eye, both in the space of the lamp.
 */
export function inLampRoom<M extends MeshStandardMaterial>(
  material: M,
  room: LampRoom,
  finish: Finish,
): M {
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, room.uniforms, finish.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform mat4 toLamp;
        varying vec3 vLamp;
        varying vec3 vEye;
        ${finish.vertex ?? ''}`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vLamp = (toLamp * modelMatrix * vec4(transformed, 1.0)).xyz;
        vEye = (toLamp * vec4(cameraPosition, 1.0)).xyz;
        ${finish.place ?? ''}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLamp;
        varying vec3 vEye;
        ${NOISE}
        ${LAMP_ROOM}
        ${finish.fragment ?? ''}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 towards = normalize(vEye - vLamp);
        float grain = 0.0;
        ${finish.color ?? ''}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = clamp(roughness + grain, 0.03, 1.0);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 normalLamp = normalize(mat3(toLamp) * transformDirectionByInverseViewMatrix(normal, viewMatrix));
        ${finish.bend ?? ''}
        normal = normalize((viewMatrix * vec4(normalLamp * mat3(toLamp), 0.0)).xyz);`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `vec3 way = reflect(-towards, normalLamp);
        float blur = 1.3 * material.roughness * material.roughness;
        vec3 mirrored = roomAround(vLamp, way, blur);
        vec4 above = shadeFromBelow(vLamp, way, blur);
        mirrored = mix(mirrored, above.rgb, above.a);
        ${finish.mirror ?? ''}
        radiance += mirrored;
        iblIrradiance += irradianceAround(normalLamp);`,
      )
      .replace('#include <aomap_fragment>', finish.light ?? '');
  };
  material.customProgramCacheKey = () => `turner-lamp-${finish.name}`;
  return material;
}
