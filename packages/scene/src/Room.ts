import {
  BoxGeometry,
  BackSide,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector4,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { captureEnvironment, prepareCapture } from './warm-up.ts';
import { NOISE } from './glsl.ts';
import { DESK, ROOM, WINDOW } from './layout.ts';

/**
 * The room behind the desk. It is always out of focus, so its features are drawn soft-edged by one
 * shader in world space, which is cheaper and cleaner than blurring real geometry afterwards.
 * Light on the walls is the window's sky light, summed over a grid of patches.
 */
export class Room extends Group {
  readonly uniforms = {
    /** Radiance of the sky seen through the glass. */
    sky: { value: new Color() },
    /** Light that has bounced about the room. */
    ambient: { value: new Color() },
    candle: { value: new Vector4() },
    candleColor: { value: new Color(1, 0.55, 0.22) },
  };

  private readonly material: ShaderMaterial;
  private readonly walls: Mesh;

  constructor() {
    super();
    const { leftX, rightX, backZ, frontZ, floorY, ceilingY } = ROOM;
    const geometry = new BoxGeometry(rightX - leftX, ceilingY - floorY, frontZ - backZ);
    geometry.translate((leftX + rightX) / 2, (floorY + ceilingY) / 2, (backZ + frontZ) / 2);
    this.material = new ShaderMaterial({
      side: BackSide,
      uniforms: {
        ...this.uniforms,
        opening: { value: new Vector4(WINDOW.minZ, WINDOW.minY, WINDOW.maxZ, WINDOW.maxY) },
        room: { value: new Vector4(leftX, backZ, floorY, WINDOW.bar) },
        pane: { value: [WINDOW.paneWidth, WINDOW.paneHeight] },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        varying vec3 vNormalIn;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          vNormalIn = -normal;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sky;
        uniform vec3 ambient;
        uniform vec4 candle;
        uniform vec3 candleColor;
        uniform vec4 opening;
        uniform vec4 room;
        uniform vec2 pane;
        varying vec3 vWorld;
        varying vec3 vNormalIn;
        ${NOISE}

        // Signed distance to a rectangle given as centre and half-size.
        float rect(vec2 p, vec2 centre, vec2 halfSize) {
          vec2 d = abs(p - centre) - halfSize;
          return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
        }
        float inside(float d, float blur) { return smoothstep(blur, -blur, d); }
        // A raised moulding along a contour: lit on the window's side, shaded on the other.
        float ridge(float d, float width, float blur) {
          return inside(abs(d) - width, blur);
        }

        vec3 skyLight(vec3 p, vec3 n) {
          vec3 sum = vec3(0.0);
          vec2 size = (opening.zw - opening.xy) / vec2(3.0, 4.0);
          for (int i = 0; i < 12; i++) {
            vec2 at = opening.xy + (vec2(float(i % 3), float(i / 3)) + 0.5) * size;
            vec3 d = vec3(room.x, at.y, at.x) - p;
            float r2 = dot(d, d) + size.x * size.y * 0.3;
            d *= inversesqrt(r2);
            sum += max(dot(n, d), 0.0) * max(-d.x, 0.0) / r2;
          }
          return sky * sum * size.x * size.y;
        }

        void main() {
          vec3 n = normalize(vNormalIn);
          vec3 p = vWorld;
          float mottle = noise(p.xy * 0.05 + p.zz * 0.05) * 0.6 + noise(p.xy * 0.17 + p.zy * 0.11) * 0.4;
          vec3 plaster = vec3(0.29, 0.31, 0.275) * (0.9 + 0.2 * mottle);
          vec3 panel = vec3(0.145, 0.168, 0.15);
          vec3 albedo = plaster;
          float relief = 1.0;
          vec3 emitted = vec3(0.0);

          if (n.z > 0.5) {
            // Back wall: dado rail and panelling below, a gilt-framed landscape above.
            float below = smoothstep(21.0, 17.0, p.y);
            albedo = mix(plaster, panel, below);
            float rail = ridge(p.y - 20.0, 2.6, 1.6);
            albedo = mix(albedo, panel * 1.25, rail);
            relief *= 1.0 - 0.45 * inside(abs(p.y - 15.4) - 1.0, 1.8);
            vec2 cell = vec2(mod(p.x + 40.0, 84.0) - 42.0, p.y + 26.0);
            float d = rect(cell, vec2(0.0), vec2(33.0, 33.0));
            relief *= 1.0 + below * (0.35 * ridge(d + 1.6, 0.9, 1.4) - 0.4 * ridge(d - 1.0, 0.9, 1.6));

            vec2 at = vec2(38.0, 76.0);
            float frame = rect(p.xy, at, vec2(39.0, 30.0));
            relief *= 1.0 - 0.5 * inside(rect(p.xy, at + vec2(4.0, -4.0), vec2(39.0, 30.0)), 5.0) * (1.0 - inside(frame, 1.2));
            vec3 gilt = vec3(0.34, 0.22, 0.09) * (0.75 + 0.8 * ridge(frame + 2.2, 0.9, 1.0));
            vec2 q = (p.xy - at) / vec2(33.0, 24.0);
            float ridgeLine = -0.12 + 0.16 * noise(vec2(q.x * 2.3 + 4.0, 0.0)) + 0.1 * q.x;
            vec3 heaven = mix(vec3(0.44, 0.38, 0.27), vec3(0.2, 0.23, 0.24), smoothstep(-0.1, 1.0, q.y + 0.4 * noise(q * vec2(2.0, 4.0))));
            vec3 land = mix(vec3(0.05, 0.055, 0.03), vec3(0.16, 0.13, 0.06), noise(q * vec2(3.0, 9.0)));
            vec3 canvas = mix(land, heaven, smoothstep(-0.07, 0.09, q.y - ridgeLine));
            albedo = mix(albedo, gilt, inside(frame, 1.0));
            albedo = mix(albedo, canvas, inside(frame + 6.0, 1.0));
          } else if (n.x > 0.5) {
            // Window wall: bright panes in a white painted casing.
            vec2 q = p.zy;
            vec2 centre = (opening.xy + opening.zw) * 0.5;
            vec2 halfSize = (opening.zw - opening.xy) * 0.5;
            float d = rect(q, centre, halfSize);
            albedo = mix(albedo, vec3(0.34, 0.34, 0.28), inside(d - 9.0, 0.8));
            relief *= 1.0 - 0.35 * ridge(d - 9.5, 0.6, 0.9);
            vec2 bars = abs(fract((q - opening.xy) / pane + 0.5) - 0.5) * pane;
            float glass = inside(d, 0.7) * smoothstep(1.0, 2.2, bars.x) * smoothstep(1.0, 2.2, bars.y);
            emitted = sky * glass * mix(0.75, 1.15, smoothstep(opening.y, opening.w, p.y));
          } else if (n.y > 0.5) {
            albedo = vec3(0.09, 0.05, 0.03);
          }

          vec3 light = skyLight(p, n) + ambient;
          vec3 toCandle = candle.xyz - p;
          float r2 = dot(toCandle, toCandle);
          light += candleColor * candle.w * max(dot(n, toCandle * inversesqrt(r2)), 0.0) / r2;
          gl_FragColor = vec4(albedo * relief * light / 3.14159 + emitted, 1.0);
        }`,
    });
    this.walls = new Mesh(geometry, this.material);
    this.add(this.walls);
  }

  /** Radiance around the desk, for reflections and ambient light on everything standing on it. */
  *bakeEnvironment(
    renderer: WebGLRenderer,
  ): Generator<Promise<unknown> | undefined, WebGLRenderTarget> {
    const scene = new Scene();
    const shared = new Mesh(this.walls.geometry, this.material);
    scene.add(shared);
    // The desk's own glow: varnished wood in full sun returns a warm light from below.
    const desk = new Mesh(
      new PlaneGeometry(DESK.width, DESK.depth),
      new MeshBasicMaterial({ color: new Color(0.34, 0.16, 0.07) }),
    );
    desk.rotation.x = -Math.PI / 2;
    desk.position.set(0, -14, DESK.centerZ);
    scene.add(desk);
    yield* prepareCapture(renderer, scene);
    const target = captureEnvironment(renderer, scene, { sigma: 0.012, near: 1, far: 1000 });
    desk.geometry.dispose();
    desk.material.dispose();
    return target;
  }

  dispose(): void {
    this.walls.geometry.dispose();
    this.material.dispose();
  }
}
