import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  type Matrix4,
  Points,
  ShaderMaterial,
  type Texture,
  Vector3,
  Vector4,
} from 'three';
import type { Air } from './Air.ts';
import { SUN_DIRECTION } from './layout.ts';

interface Volume {
  min: readonly [number, number, number];
  size: readonly [number, number, number];
}

/** The air around the desk, and the part of it next to the book, where motes are denser. */
const WIDE: Volume = { min: [-105, 0, -110], size: [185, 85, 160] };
const NEAR: Volume = { min: [-34, 0, -26], size: [68, 46, 62] };
const NEAR_SHARE = 0.45;
/** Settling speed of coarse household dust, cm/s. */
const SETTLING = 0.18;

/**
 * Motes drifting in the beam. Each is advected through the `Air` on the CPU (a few thousand motes
 * and a dozen puffs cost well under a millisecond) and drawn as a lens would see it: a point in
 * focus, a dim disc out of focus, bright only where the window lets the sun through.
 */
export class Dust extends Points<BufferGeometry, ShaderMaterial> {
  private readonly motes: number;
  private readonly positions: Float32Array;
  private readonly scratch = new Float32Array(3);
  /** Seconds that each half of the motes has yet to move for. */
  private readonly owed: [number, number] = [0, 0];
  private turn: 0 | 1 = 0;

  constructor(
    count: number,
    sunPattern: Texture,
    sunMatrix: Matrix4,
    random: () => number = Math.random,
  ) {
    const positions = new Float32Array(count * 3);
    const traits = new Float32Array(count * 4);
    const nearCount = Math.round(count * NEAR_SHARE);
    for (let i = 0; i < count; i++) {
      const { min, size } = i < nearCount ? NEAR : WIDE;
      for (let axis = 0; axis < 3; axis++) {
        positions[i * 3 + axis] = min[axis]! + random() * size[axis]!;
      }
      // Radius in cm: many fine specks, a few large flakes. Then tumbling phase, rate and gloss.
      traits[i * 4] = 0.008 + 0.02 * random() ** 4;
      traits[i * 4 + 1] = random() * Math.PI * 2;
      traits[i * 4 + 2] = 0.3 + 1.4 * random();
      traits[i * 4 + 3] = random();
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('traits', new BufferAttribute(traits, 4));

    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: {
        sunPattern: { value: sunPattern },
        sunMatrix: { value: sunMatrix },
        sunDirection: { value: SUN_DIRECTION },
        sunColor: { value: new Color() },
        candle: { value: new Vector4() },
        candleColor: { value: new Color(1, 0.6, 0.28) },
        eye: { value: new Vector3() },
        time: { value: 0 },
        focus: { value: 60 },
        /** Aperture radius of the notional lens, cm. */
        aperture: { value: 0.22 },
        /** Drawing-buffer pixels per unit of tan(angle). */
        focalPixels: { value: 1000 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 traits;
        uniform sampler2D sunPattern;
        uniform mat4 sunMatrix;
        uniform vec3 sunDirection;
        uniform vec3 sunColor;
        uniform vec4 candle;
        uniform vec3 candleColor;
        uniform vec3 eye;
        uniform float time;
        uniform float focus;
        uniform float focalPixels;
        varying vec3 vColor;
        varying float vSoftness;

        uniform float aperture;

        // Henyey-Greenstein, normalised to 1 at right angles: dust scatters mostly forward, which is
        // why it glows when seen against the light.
        float phase(float c) {
          const float g = 0.62;
          return pow((1.0 + g * g) / (1.0 + g * g - 2.0 * g * c), 1.5);
        }

        void main() {
          vec4 view = viewMatrix * vec4(position, 1.0);
          float depth = max(-view.z, 0.1);
          gl_Position = projectionMatrix * view;

          vec4 s = sunMatrix * vec4(position, 1.0);
          float sun = texture2D(sunPattern, s.xy / s.w).r;
          vec3 toEye = normalize(eye - position);
          vec3 light = sunColor * sun * phase(dot(sunDirection, toEye));
          vec3 fromCandle = position - candle.xyz;
          float r2 = dot(fromCandle, fromCandle) + 9.0;
          light += candleColor * candle.w / r2 * phase(dot(fromCandle * inversesqrt(r2), toEye));

          // Flakes tumble slowly and flash when a face catches the light.
          float tumble = abs(sin(traits.y + time * traits.z));
          light *= 0.12 + traits.w * traits.w * (0.8 * tumble + 3.2 * pow(tumble, 10.0));

          float coc = aperture * abs(depth - focus) / focus;
          float radius = traits.x + coc;
          float pixels = max(radius * focalPixels / depth, 0.75);
          float area = pixels * depth / focalPixels;
          float energy = traits.x * traits.x / (area * area);

          float fade = smoothstep(0.0, 2.5, position.y) * smoothstep(5.0, 16.0, depth);
          vColor = light * energy * fade;
          vSoftness = clamp(1.5 / pixels, 0.12, 1.0);
          gl_PointSize = 2.0 * pixels + 1.0;
          if (max(max(vColor.r, vColor.g), vColor.b) < 0.0008) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vSoftness;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float disc = smoothstep(1.0, 1.0 - vSoftness, r);
          // Out of focus, a lens leaves a slightly brighter rim.
          disc *= mix(0.8 + 0.45 * r * r, 1.0, smoothstep(0.3, 1.0, vSoftness));
          gl_FragColor = vec4(vColor * disc, 1.0);
        }`,
    });
    super(geometry, material);
    this.motes = count;
    this.positions = positions;
    this.frustumCulled = false;
    this.renderOrder = 11;
  }

  /** Still air hardly moves the motes, so only every other one takes its step then, and a double one next time. */
  step(dt: number, air: Air): void {
    this.owed[0] += dt;
    this.owed[1] += dt;
    this.turn = this.turn === 0 ? 1 : 0;
    this.move(this.turn, air);
    if (air.stirred) this.move(this.turn === 0 ? 1 : 0, air);
    this.geometry.getAttribute('position').needsUpdate = true;
  }

  private move(half: 0 | 1, air: Air): void {
    const { positions, scratch } = this;
    const dt = this.owed[half];
    this.owed[half] = 0;
    const nearCount = Math.round(this.motes * NEAR_SHARE);
    const traits = this.geometry.getAttribute('traits').array;
    for (let i = half; i < this.motes; i += 2) {
      const { min, size } = i < nearCount ? NEAR : WIDE;
      const at = i * 3;
      air.velocityAt(positions[at]!, positions[at + 1]!, positions[at + 2]!, scratch);
      scratch[1]! -= SETTLING * (0.5 + traits[i * 4 + 3]!);
      for (let axis = 0; axis < 3; axis++) {
        const low = min[axis]!;
        const span = size[axis]!;
        let value = positions[at + axis]! + scratch[axis]! * dt;
        // Leave by one side, enter by the other; motes fade out near the desk before they wrap.
        if (value < low) value += span;
        else if (value > low + span) value -= span;
        positions[at + axis] = value;
      }
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
