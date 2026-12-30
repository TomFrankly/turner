import {
  AdditiveBlending,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Matrix4,
  Mesh,
  type PerspectiveCamera,
  Points,
  ShaderMaterial,
  Vector3,
  Vector4,
} from 'three';
import type { Lights } from './lights.ts';
import { randomFrom } from './detail.ts';

/** Side of the cube of air, around the reader's line of sight, that holds the dust. */
const CUBE = 190;

/**
 * Motes in the window light and the faint shafts they make together. Motes wander along fixed paths
 * computed in the vertex shader, and the cube of air they fill repeats, so that it can follow the reader
 * along any wall at no cost.
 */
export class Atmosphere extends Group {
  private readonly dust: Points<BufferGeometry, ShaderMaterial>;
  private readonly haze: Mesh<BufferGeometry, ShaderMaterial>;
  /** The upper side of what stands before the shelves, in world space: no shaft is seen beyond it. */
  readonly cover = new Box3(new Vector3(), new Vector3());

  constructor(motes: number, steps: number, lights: Lights) {
    super();
    const shared = {
      pattern: { value: lights.patternTexture },
      sunMatrix: { value: lights.sunMatrix },
      sunDirection: { value: lights.sunDirection },
      sunColor: { value: new Color() },
      eye: { value: new Vector3() },
    };

    const random = randomFrom(5);
    const points = new BufferGeometry();
    points.setAttribute(
      'position',
      new BufferAttribute(
        Float32Array.from({ length: motes * 3 }, () => random() * CUBE),
        3,
      ),
    );
    points.setAttribute(
      'traits',
      new BufferAttribute(
        Float32Array.from({ length: motes * 4 }, (_, i) =>
          i % 4 === 0 ? 0.011 + 0.03 * random() ** 4 : random(),
        ),
        4,
      ),
    );
    this.dust = new Points(
      points,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: {
          ...shared,
          time: { value: 0 },
          centre: { value: new Vector3() },
          focus: { value: 200 },
          focalPixels: { value: 1000 },
          lamp: { value: new Vector4() },
        },
        vertexShader: /* glsl */ `
          attribute vec4 traits;
          uniform sampler2D pattern;
          uniform mat4 sunMatrix;
          uniform vec3 sunDirection;
          uniform vec3 sunColor;
          uniform vec3 eye;
          uniform vec3 centre;
          uniform vec4 lamp;
          uniform float time;
          uniform float focus;
          uniform float focalPixels;
          varying vec3 vColor;
          varying float vSoftness;

          float phase(float c) {
            const float g = 0.6;
            return pow((1.0 + g * g) / (1.0 + g * g - 2.0 * g * c), 1.5);
          }

          void main() {
            float slow = time * (0.5 + traits.z);
            vec3 p = position + vec3(
              2.2 * sin(slow * 0.23 + traits.y * 6.3) + time * 0.5 * (traits.w - 0.4),
              1.6 * sin(slow * 0.19 + traits.z * 6.3) - time * 0.35 * traits.w,
              2.0 * sin(slow * 0.21 + traits.w * 6.3));
            vec3 low = centre - ${(CUBE / 2).toFixed(1)};
            p = low + mod(p - low, ${CUBE.toFixed(1)});
            vec3 inside = abs(p - centre) / ${(CUBE / 2).toFixed(1)};
            float fade = 1.0 - smoothstep(0.75, 1.0, max(max(inside.x, inside.y), inside.z));

            vec4 view = viewMatrix * vec4(p, 1.0);
            float depth = max(-view.z, 0.1);
            gl_Position = projectionMatrix * view;
            vec4 s = sunMatrix * vec4(p, 1.0);
            vec3 toEye = normalize(eye - p);
            vec3 light = sunColor * texture2D(pattern, s.xy / s.w).r * phase(dot(sunDirection, toEye));
            vec3 fromLamp = p - lamp.xyz;
            float r2 = dot(fromLamp, fromLamp);
            light += vec3(1.0, 0.6, 0.28) * lamp.w / r2 * phase(dot(fromLamp * inversesqrt(r2), toEye));
            float tumble = abs(sin(traits.y * 6.3 + time * (0.3 + 1.4 * traits.z)));
            light *= 0.15 + traits.w * traits.w * (0.8 * tumble + 3.0 * pow(tumble, 10.0));

            float blur = 0.3 * abs(depth - focus) / focus;
            float pixels = max((traits.x + blur) * focalPixels / depth, 0.75);
            float area = pixels * depth / focalPixels;
            // A glint may shine but not flare.
            vColor = min(light, vec3(2.5)) * traits.x * traits.x / (area * area) * fade * smoothstep(8.0, 30.0, depth);
            vSoftness = clamp(1.5 / pixels, 0.12, 1.0);
            gl_PointSize = 2.0 * pixels + 1.0;
            if (max(max(vColor.r, vColor.g), vColor.b) < 0.0008) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vSoftness;
          void main() {
            float r = length(gl_PointCoord - 0.5) * 2.0;
            gl_FragColor = vec4(vColor * smoothstep(1.0, 1.0 - vSoftness, r), 1.0);
          }`,
      }),
    );

    const triangle = new BufferGeometry();
    triangle.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.haze = new Mesh(
      triangle,
      new ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: AdditiveBlending,
        defines: { STEPS: steps },
        uniforms: {
          ...shared,
          fromClip: { value: new Matrix4() },
          /** Plane of the spines in view: a point and a normal. */
          shelf: { value: new Vector4(0, 0, 1, 24) },
          strength: { value: 1 },
          coverMin: { value: this.cover.min },
          coverMax: { value: this.cover.max },
        },
        vertexShader: /* glsl */ `
          uniform mat4 fromClip;
          uniform vec3 eye;
          varying vec3 vRay;
          void main() {
            vec4 far = fromClip * vec4(position.xy, 1.0, 1.0);
            vRay = far.xyz / far.w - eye;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D pattern;
          uniform mat4 sunMatrix;
          uniform vec3 sunDirection;
          uniform vec3 sunColor;
          uniform vec3 eye;
          uniform vec4 shelf;
          uniform float strength;
          uniform vec3 coverMin;
          uniform vec3 coverMax;
          varying vec3 vRay;
          void main() {
            vec3 ray = normalize(vRay);
            float end = 420.0;
            float toShelf = (shelf.w - dot(eye, shelf.xyz)) / dot(ray, shelf.xyz);
            if (toShelf > 0.0) end = min(end, toShelf);
            float toFloor = -eye.y / ray.y;
            if (toFloor > 0.0) end = min(end, toFloor);
            if (coverMax.x > coverMin.x) {
              float toCover = (coverMax.y - eye.y) / ray.y;
              vec2 on = eye.xz + ray.xz * toCover;
              if (toCover > 0.0 && all(greaterThan(on, coverMin.xz)) && all(lessThan(on, coverMax.xz))) end = min(end, toCover);
            }
            float start = 12.0;
            float stride = max(end - start, 0.0) / float(STEPS);
            float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            vec4 p = sunMatrix * vec4(eye + ray * (start + stride * (0.35 + 0.3 * jitter)), 1.0);
            vec4 dp = sunMatrix * vec4(ray * stride, 0.0);
            float reach = length(dp.xy / p.w) * float(textureSize(pattern, 0).x);
            float lod = max(log2(reach) - 1.0, 0.0);
            float sum = 0.0;
            for (int i = 0; i < STEPS; i++) {
              vec2 at = p.xy / p.w;
              // Outside the lit cone the texture would smear its border.
              if (all(greaterThan(at, vec2(0.0))) && all(lessThan(at, vec2(1.0)))) sum += textureLod(pattern, at, lod).r;
              p += dp;
            }
            float c = dot(sunDirection, -ray);
            const float g = 0.15;
            float phase = pow((1.0 + g * g) / (1.0 + g * g - 2.0 * g * c), 1.5);
            gl_FragColor = vec4(strength * sunColor * sum * stride * 0.00006 * phase, 1.0);
          }`,
      }),
    );
    this.dust.frustumCulled = this.haze.frustumCulled = false;
    this.haze.renderOrder = 10;
    this.dust.renderOrder = 11;
    this.add(this.haze, this.dust);
  }

  /** Of the shafts, 0 to 1. They take a good part of a frame's time, and without them none. */
  set shafts(strength: number) {
    this.haze.material.uniforms.strength!.value = strength;
    this.haze.visible = strength > 0;
  }

  /**
   * @param focus a point on the shelves, in the middle of the view
   * @param normal the way those shelves face
   */
  follow(
    camera: PerspectiveCamera,
    focus: Vector3,
    normal: Vector3,
    lights: Lights,
    height: number,
    time: number,
  ): void {
    const dust = this.dust.material.uniforms;
    const haze = this.haze.material.uniforms;
    const eye = dust.eye!.value as Vector3;
    eye.setFromMatrixPosition(camera.matrixWorld);
    dust.sunColor!.value.copy(lights.sun.color).multiplyScalar(lights.sun.intensity * 0.8);
    dust.time!.value = time;
    dust.focus!.value = eye.distanceTo(focus);
    (dust.centre!.value as Vector3).copy(focus).addScaledVector(normal, CUBE * 0.4);
    dust.focalPixels!.value = (height / 2) * camera.projectionMatrix.elements[5]!;
    const { x, y, z } = lights.lamp.position;
    dust.lamp!.value.set(x, y, z, lights.lamp.intensity * 0.12);
    haze.fromClip!.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    haze.shelf!.value.set(normal.x, normal.y, normal.z, normal.dot(focus));
  }

  dispose(): void {
    for (const part of [this.dust, this.haze]) {
      part.geometry.dispose();
      part.material.dispose();
    }
  }
}
