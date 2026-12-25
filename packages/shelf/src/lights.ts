import {
  Box2,
  type Box3,
  BoxGeometry,
  Color,
  DoubleSide,
  BackSide,
  Group,
  HalfFloatType,
  HemisphereLight,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SpotLight,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { captureEnvironment } from '@turner/scene/warm-up';
import { NOISE } from '@turner/scene';
import type { Plan } from './setting.ts';

export type Mood = 'afternoon' | 'evening';

/** Radiance relative to display white, on the scale of the study's: see `LEVELS` in `@turner/scene`. */
const LEVELS = {
  afternoon: {
    sun: 8.2,
    sunColor: new Color(1, 0.85, 0.64),
    environment: 0.7,
    bounce: 0.34,
    lamp: 0,
  },
  evening: {
    sun: 0.2,
    sunColor: new Color(0.5, 0.66, 1),
    environment: 0.09,
    bounce: 0.34,
    lamp: 1,
  },
};

const LAMP_COLOR = new Color(1, 0.68, 0.38);

/** The way sunlight travels: from high on the left, across the spines, into the shelves. */
const ALONG_WALL = new Vector3(0.68, -0.5, -0.54).normalize();
/** With rows behind rows it must come down more steeply to reach into the aisles. */
const INTO_AISLES = new Vector3(0.42, -0.78, -0.46).normalize();
/** Half-widths of the lit area, cm. Few steps, so that shadows change resolution seldom. */
const REACHES = [150, 260, 460, 900];

/**
 * Sunlight through a row of windows behind the reader, a lamp for the evening, and the light the room
 * throws back. The sun and the lamp follow the part of the library in view, so that shadows there are
 * always drawn finely; the pattern of the windows stays where it is.
 */
export class Lights extends Group {
  readonly sun: SpotLight;
  readonly lamp: SpotLight;
  /** World position to window pattern; divide by w. */
  readonly sunMatrix: Matrix4;
  readonly sunDirection = ALONG_WALL.clone();
  readonly focus = new Vector3();
  private readonly bounce = new HemisphereLight(
    new Color(1, 0.92, 0.82),
    new Color(0.72, 0.43, 0.24),
    0,
  );
  private readonly pattern: WebGLRenderTarget;
  private readonly painter: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly painterCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private reach = 0;
  private stale = true;
  private readonly lampFocus = new Vector3();
  private readonly lampNormal = new Vector3(0, 0, 1);
  private lampRadius = 0;
  /** How far the shelves in view face away from the sun, 0 to 1. */
  private turned = 0;
  private room: Plan | undefined;
  private dusk = 0;

  constructor(options: { shadowMap: number; pattern: number }) {
    super();
    const sun = new SpotLight(new Color(), 1, 0, 0.1, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(options.shadowMap, options.shadowMap);
    sun.shadow.normalBias = 0.05;
    sun.shadow.radius = 2.2;
    this.sun = sun;
    this.sunMatrix = sun.shadow.matrix;

    this.pattern = new WebGLRenderTarget(options.pattern, options.pattern, {
      type: HalfFloatType,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    });
    sun.map = this.pattern.texture;

    const lamp = new SpotLight(LAMP_COLOR, 0, 0, 0.95, 0.9, 2);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(options.shadowMap / 2, options.shadowMap / 2);
    lamp.shadow.camera.near = 40;
    lamp.shadow.camera.far = 700;
    lamp.shadow.bias = -0.0008;
    lamp.shadow.normalBias = 0.08;
    lamp.shadow.radius = 4;
    this.lamp = lamp;
    for (const light of [sun, lamp]) light.shadow.autoUpdate = false;

    this.painter = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          fromClip: { value: new Matrix4() },
          eye: { value: sun.position },
          time: { value: 0 },
          windowZ: { value: 0 },
          /** Middle of the first window, distance to the next, and rows of windows if above 0. */
          opening: { value: new Vector4() },
          halfSize: { value: new Vector2() },
          pane: { value: new Vector2(40, 46) },
        },
        vertexShader: /* glsl */ `
          varying vec2 vClip;
          void main() {
            vClip = position.xy;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform mat4 fromClip;
          uniform vec3 eye;
          uniform float time;
          uniform float windowZ;
          uniform vec4 opening;
          uniform vec2 halfSize;
          uniform vec2 pane;
          varying vec2 vClip;
          ${NOISE}

          // The sun is 0.53 degrees wide, and the windows are some 5 m from the shelves.
          const float PENUMBRA = 2.1;
          const float BAR = 4.2;

          void main() {
            vec4 p = fromClip * vec4(vClip, 1.0, 1.0);
            vec3 ray = p.xyz / p.w - eye;
            vec2 q = (eye + ray * ((windowZ - eye.z) / ray.z)).xy - opening.xy;
            float number = floor(q.x / opening.z + 0.5);
            q.x -= number * opening.z;
            if (opening.w > 0.0) q.y -= floor(q.y / opening.w + 0.5) * opening.w;

            vec2 cell = floor(q / pane) + number * 3.0;
            vec2 ripple = vec2(noise(q * 0.07 + cell * 7.3), noise(q * 0.06 - cell * 4.1)) - 0.5;
            float streaks = noise(vec2(q.x * 0.12 + q.y * 0.04, q.y * 0.025) + cell * 3.7 + ripple * 2.0);
            vec2 glass = q + ripple * 1.4;
            vec2 bars = abs(fract(glass / pane + 0.5) - 0.5) * pane;
            vec2 clear = smoothstep(BAR * 0.5 - PENUMBRA, BAR * 0.5 + PENUMBRA, bars);
            vec2 edge = smoothstep(-PENUMBRA, PENUMBRA, halfSize - abs(q));
            float light = clear.x * clear.y * edge.x * edge.y * (0.9 + 0.2 * streaks);

            // Leaves stir in front of the upper panes.
            vec2 sway = vec2(sin(time * 0.31) + 0.5 * sin(time * 0.83), cos(time * 0.27)) * 2.4;
            float leaves = 0.6 * noise((q + sway) * 0.05 + number) + 0.4 * noise((q + sway * 1.7) * 0.13 + 9.0);
            float shaded = smoothstep(-0.2, 1.0, q.y / halfSize.y + 0.3 * q.x / halfSize.x);
            light *= 1.0 - 0.8 * shaded * smoothstep(0.42, 0.6, leaves);
            gl_FragColor = vec4(vec3(light), 1.0);
          }`,
      }),
    );
    this.painter.frustumCulled = false;
    this.add(sun, sun.target, lamp, lamp.target, this.bounce);
    this.setDusk(0);
  }

  get patternTexture(): Texture {
    return this.pattern.texture;
  }

  get lampOn(): boolean {
    return this.lamp.intensity > 0;
  }

  /** Lays out the windows for a room. `front` is the z of the first row's shelves. */
  fit(plan: Plan, front: number, cases: { first: number; pitch: number }, deep: boolean): void {
    this.room = plan;
    this.sunDirection.copy(deep ? INTO_AISLES : ALONG_WALL);
    const d = this.sunDirection;
    const { opening, halfSize, windowZ } = this.painter.material.uniforms;
    const away = 320;
    windowZ!.value = front + away;
    const travel = away / -d.z;
    // A window to every third bookcase, its light falling a little left of centre. Seen from the
    // shelves it is as wide and as tall as the patch it casts.
    const x = cases.first - d.x * travel - 4;
    const y = Math.min(plan.height, 230) * 0.56 - d.y * travel;
    opening!.value.set(x, y, Math.max(cases.pitch * 3, 280), deep ? 330 : 0);
    halfSize!.value.set(58, deep ? 130 : 96);
    this.reach = 0;
  }

  /** Centres the light on what is in view. Returns true if shadows have to be drawn again. */
  follow(focus: Vector3, normal: Vector3, radius: number, dt: number): boolean {
    // Whoever else asks for shadows from here on means all of them.
    for (const { shadow } of [this.sun, this.lamp])
      if (shadow.map && !shadow.needsUpdate) shadow.map.scissorTest = false;
    const reach = REACHES.find((r) => r >= radius) ?? REACHES.at(-1)!;
    let changed = false;
    // Moving the light a whole number of shadow texels at a time keeps edges from crawling.
    const texel = (2 * reach) / this.sun.shadow.mapSize.x;
    const grid = texel * 64;
    const at = new Vector3(
      Math.round(focus.x / grid) * grid,
      Math.round(Math.min(focus.y, 200) / grid) * grid,
      Math.round(focus.z / grid) * grid,
    );
    if (reach !== this.reach || at.distanceTo(this.focus) > reach * 0.12) {
      this.reach = reach;
      this.focus.copy(at);
      this.aimSun();
      changed = true;
    }
    // Shelves that face away from the windows are read by lamplight in the afternoon too.
    const turned = Math.max(0, normal.dot(this.sunDirection));
    if (Math.abs(turned - this.turned) > 0.01) {
      this.turned = turned;
      this.setDusk(this.dusk);
      changed = true;
    }
    if (radius !== this.lampRadius || !normal.equals(this.lampNormal)) {
      this.lampRadius = radius;
      this.lampNormal.copy(normal);
      this.setDusk(this.dusk);
      this.aimLamp();
      changed ||= this.lampOn;
    }
    if (this.lampOn) {
      const ease = 1 - Math.exp(-dt * 2.5);
      const before = this.lampFocus.distanceTo(focus);
      if (before > 1.5) {
        this.lampFocus.lerp(focus, before > 800 || dt === 0 ? 1 : ease);
        this.aimLamp();
        changed = true;
      }
    } else {
      this.lampFocus.copy(focus);
      this.aimLamp();
    }
    if (changed) this.refresh();
    return changed;
  }

  /** Seen from further off, the lamp is raised so that its light takes in as much as the view. */
  private get spread(): number {
    return Math.max(1, Math.min(4, this.lampRadius / 190));
  }

  /**
   * Asks for new shadows, everywhere or only of what is within `region`, in world space. The rest of a shadow
   * map then keeps its contents to the bit, and costs next to nothing.
   */
  refresh(region?: Box3): void {
    redraw(this.sun, region);
    if (this.lampOn) redraw(this.lamp, region);
  }

  /** 0 in the afternoon, 1 in the evening. */
  setDusk(dusk: number): void {
    this.dusk = dusk;
    const { afternoon: a, evening: b } = LEVELS;
    const mix = (from: number, to: number) => from + (to - from) * dusk;
    this.sun.color.lerpColors(a.sunColor, b.sunColor, dusk);
    this.sun.intensity = mix(a.sun, b.sun);
    this.bounce.intensity = mix(a.bounce, b.bounce);
    const lit = Math.min(1, Math.max(0, (dusk - 0.35) / 0.5));
    const wasOn = this.lampOn;
    const lamplight = Math.max(lit * lit * (3 - 2 * lit), 1.1 * this.turned);
    this.lamp.intensity = 88000 * lamplight * this.spread ** 2.35;
    if (this.lampOn !== wasOn) this.refresh();
  }

  /** Strength of the light the room reflects. */
  get environmentIntensity(): number {
    const { afternoon: a, evening: b } = LEVELS;
    // Eyes adapt: seen from further off, a dark library shows more of itself.
    const evening = b.environment * (1 + 0.45 * (this.spread - 1));
    return a.environment + (evening - a.environment) * this.dusk;
  }

  paint(renderer: WebGLRenderer, time: number, animate: boolean): void {
    if (!this.stale && !animate) return;
    this.stale = false;
    this.painter.material.uniforms.time!.value = time;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.pattern);
    renderer.render(this.painter, this.painterCamera);
    renderer.setRenderTarget(previous);
  }

  dispose(): void {
    this.sun.dispose();
    this.lamp.dispose();
    this.bounce.dispose();
    this.pattern.dispose();
    this.painter.geometry.dispose();
    this.painter.material.dispose();
  }

  private aimSun(): void {
    const { sun, reach } = this;
    // So far off that the rays are all but parallel.
    const distance = Math.max(2600, reach * 9);
    sun.target.position.copy(this.focus);
    sun.position.copy(this.focus).addScaledVector(this.sunDirection, -distance);
    sun.angle = Math.asin(reach / distance);
    const { shadow } = sun;
    const span = reach * 1.3 + 260;
    shadow.camera.near = distance - span;
    shadow.camera.far = distance + span;
    shadow.bias = -0.35 / (2 * span);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    shadow.updateMatrices(sun);
    this.painter.material.uniforms
      .fromClip!.value.copy(shadow.camera.matrixWorld)
      .multiply(shadow.camera.projectionMatrixInverse);
    this.stale = true;
  }

  private aimLamp(): void {
    const { lamp, lampFocus: at } = this;
    const height = Math.min(this.room?.height ?? 200, 215) + 18;
    const { x, z } = this.lampNormal;
    const k = this.spread;
    lamp.target.position.set(at.x + 6 * z, Math.max(at.y - 12, 20), at.z - 6 * x);
    // Over the reader's right shoulder.
    lamp.position.set(
      at.x + k * (62 * z + 128 * x),
      Math.max(height, at.y + 60) * (0.4 + 0.6 * k),
      at.z + k * (128 * z - 62 * x),
    );
    lamp.shadow.camera.far = 700 * k;
    lamp.updateMatrixWorld();
    lamp.target.updateMatrixWorld();
  }
}

/** Has the shadow map of a light drawn anew, or the part of it that `region` lies in. */
function redraw({ shadow }: SpotLight, region?: Box3): void {
  const { map, matrix, needsUpdate } = shadow;
  shadow.needsUpdate = true;
  if (!map) return;
  // Asked for already, all of it, and not drawn yet.
  if (needsUpdate && !map.scissorTest) return;
  map.scissorTest = region !== undefined;
  if (!region) return;
  const area = new Box2();
  for (let i = 0; i < 8; i++) {
    const { x, y, z } = new Vector3(
      region[i & 1 ? 'max' : 'min'].x,
      region[i & 2 ? 'max' : 'min'].y,
      region[i & 4 ? 'max' : 'min'].z,
    ).applyMatrix4(matrix);
    // Behind the light nothing can be said about where it is.
    if (z < 0 || z > 1) return void (map.scissorTest = false);
    area.expandByPoint(new Vector2(x * map.width, y * map.height));
  }
  area.min.floor().subScalar(1);
  area.max.ceil().addScalar(1);
  const { scissor } = map;
  if (needsUpdate)
    area.union(
      new Box2(
        new Vector2(scissor.x, scissor.y),
        new Vector2(scissor.x + scissor.z, scissor.y + scissor.w),
      ),
    );
  area.intersect(new Box2(new Vector2(), new Vector2(map.width, map.height)));
  if (area.isEmpty()) scissor.set(0, 0, 0, 0);
  else scissor.set(area.min.x, area.min.y, area.max.x - area.min.x, area.max.y - area.min.y);
}

/**
 * What polished wood, gilding and leather see around them: a dim room with tall windows on the left of the
 * reader and a pale ceiling. Baked once.
 */
export function bakeReflections(renderer: WebGLRenderer): WebGLRenderTarget {
  const scene = new Scene();
  const glow = (
    r: number,
    g: number,
    b: number,
    side: typeof BackSide | typeof DoubleSide = DoubleSide,
  ) => new MeshBasicMaterial({ color: new Color(r, g, b), side });
  const meshes: Mesh[] = [];
  const add = (mesh: Mesh, x: number, y: number, z: number, look = true) => {
    mesh.position.set(x, y, z);
    if (look) mesh.lookAt(0, 0, 0);
    scene.add(mesh);
    meshes.push(mesh);
  };
  add(new Mesh(new BoxGeometry(12, 6, 12), glow(0.2, 0.175, 0.14, BackSide)), 0, 0.6, 0, false);
  for (const [x, z] of [
    [-3.6, 4.4],
    [-0.6, 5.4],
    [2.8, 5],
  ] as const) {
    for (const y of [-0.1, 1.5])
      add(new Mesh(new PlaneGeometry(1.5, 1.35), glow(3.7, 3.55, 3.3)), x, y, z);
  }
  const floor = new Mesh(new PlaneGeometry(9, 9), glow(0.3, 0.17, 0.085));
  floor.rotation.x = -Math.PI / 2;
  add(floor, 0, -2, 1.5, false);
  const target = captureEnvironment(renderer, scene, {
    sigma: 0.02,
    near: 0.1,
    far: 50,
    size: 128,
  });
  for (const mesh of meshes) {
    mesh.geometry.dispose();
    (mesh.material as MeshBasicMaterial).dispose();
  }
  return target;
}
