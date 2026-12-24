import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Matrix4,
  Mesh,
  type PerspectiveCamera,
  ShaderMaterial,
  type Texture,
  Vector3,
  Vector4,
} from 'three';
import { DESK, ROOM, SUN_DIRECTION } from './layout.ts';

/**
 * The faint shaft of light in the air. A single full-screen triangle marches each view ray through
 * the sun's window pattern. The desk and walls are planes, so the end of each ray is solved
 * directly and no depth buffer is needed; the haze between a small object and the desk behind it is
 * too thin to matter.
 */
export class Haze extends Mesh<BufferGeometry, ShaderMaterial> {
  constructor(steps: number, sunPattern: Texture, sunMatrix: Matrix4) {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    const material = new ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: AdditiveBlending,
      defines: { STEPS: steps },
      uniforms: {
        sunPattern: { value: sunPattern },
        sunMatrix: { value: sunMatrix },
        sunDirection: { value: SUN_DIRECTION },
        sunColor: { value: new Color() },
        eye: { value: new Vector3() },
        fromClip: { value: new Matrix4() },
        /** Scattering per cm. */
        density: { value: 0.00007 },
        desk: {
          value: new Vector4(
            -DESK.width / 2,
            DESK.centerZ - DESK.depth / 2,
            DESK.width / 2,
            DESK.centerZ + DESK.depth / 2,
          ),
        },
        walls: { value: new Vector4(ROOM.leftX, ROOM.backZ, ROOM.rightX, ROOM.floorY) },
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
        uniform sampler2D sunPattern;
        uniform mat4 sunMatrix;
        uniform vec3 sunDirection;
        uniform vec3 sunColor;
        uniform vec3 eye;
        uniform float density;
        uniform vec4 desk;
        uniform vec4 walls;
        varying vec3 vRay;

        float toPlane(float origin, float slope, float plane) {
          float t = (plane - origin) / slope;
          return t > 0.0 ? t : 1.0e4;
        }

        void main() {
          vec3 ray = normalize(vRay);
          float end = min(toPlane(eye.x, ray.x, walls.x), toPlane(eye.z, ray.z, walls.y));
          end = min(min(end, toPlane(eye.x, ray.x, walls.z)), toPlane(eye.y, ray.y, walls.w));
          float onDesk = toPlane(eye.y, ray.y, 0.0);
          vec2 at = eye.xz + ray.xz * onDesk;
          if (all(greaterThan(at, desk.xy)) && all(lessThan(at, desk.zw))) end = min(end, onDesk);
          end = min(end, 320.0);

          float start = 6.0;
          float stride = (end - start) / float(STEPS);
          // Interleaved gradient noise hides what banding is left (Jimenez 2014).
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec4 p = sunMatrix * vec4(eye + ray * (start + stride * (0.35 + 0.3 * jitter)), 1.0);
          vec4 dp = sunMatrix * vec4(ray * stride, 0.0);
          // Read the mip level whose texels match the stride: a smooth shaft from few steps.
          float reach = length(dp.xy / p.w) * float(textureSize(sunPattern, 0).x);
          float lod = max(log2(reach) - 1.2, 0.0);
          float sum = 0.0;
          for (int i = 0; i < STEPS; i++) {
            sum += textureLod(sunPattern, p.xy / p.w, lod).r;
            p += dp;
          }
          float c = dot(sunDirection, -ray);
          const float g = 0.45;
          float phase = pow((1.0 + g * g) / (1.0 + g * g - 2.0 * g * c), 1.5);
          gl_FragColor = vec4(sunColor * sum * stride * density * phase, 1.0);
        }`,
    });
    super(geometry, material);
    this.frustumCulled = false;
    this.renderOrder = 10;
  }

  follow(camera: PerspectiveCamera): void {
    const { eye, fromClip } = this.material.uniforms;
    eye!.value.setFromMatrixPosition(camera.matrixWorld);
    fromClip!.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
