import {
  Color,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  type Object3D,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  SpotLight,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { NOISE } from './glsl.ts';
import { ROOM, SUN_DIRECTION, WINDOW } from './layout.ts';

/** Far enough away for the rays to be all but parallel over the desk. */
const DISTANCE = 1500;
/** Half-width of the beam, cm; just encloses the window as seen from the sun. */
const BEAM_RADIUS = 76;

/**
 * Sunlight through the window.
 *
 * The light is a distant, narrow SpotLight so that three.js itself projects the window pattern onto
 * every lit material: `SpotLight.map` shares its matrix with the shadow map. The pattern is drawn
 * here by tracing each ray back to the window plane, and the dust and the haze sample the same
 * texture, so light, shadow, motes and shafts always agree.
 */
export class Sun {
  readonly light: SpotLight;
  /** World position to pattern coordinates; divide by w. */
  readonly matrix: Matrix4;
  private readonly pattern: WebGLRenderTarget;
  private readonly painter: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly painterCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(options: { shadowMapHeight: number; patternSize: number }) {
    const light = new SpotLight(
      new Color(1, 0.86, 0.66),
      1,
      0,
      Math.asin(BEAM_RADIUS / DISTANCE),
      0,
      0,
    );
    light.target.position.set(4, 0, 4);
    light.position.copy(light.target.position).addScaledVector(SUN_DIRECTION, -DISTANCE);
    light.castShadow = true;
    // The beam strikes the desk at 33 degrees, which stretches the shadow map along it by 1 / sin 33.
    // Twice as many texels on that axis even the density out.
    const shadow = light.shadow;
    shadow.mapSize.set(options.shadowMapHeight / 2, options.shadowMapHeight);
    shadow.aspect = 2;
    shadow.camera.near = DISTANCE - 150;
    shadow.camera.far = DISTANCE + 150;
    // Depth is nearly linear over this short range, so the bias amounts to 0.2 cm: what the filter
    // spans when a page lies at 57 degrees to the light. There is almost no normal bias, because a
    // sheet of paper is lit from either side of a single surface and it would push one side the
    // wrong way.
    shadow.bias = -0.0007;
    shadow.normalBias = 0.01;
    shadow.radius = 1.6 * (options.shadowMapHeight / 4096);
    this.light = light;
    this.matrix = shadow.matrix;

    this.pattern = new WebGLRenderTarget(options.patternSize, options.patternSize, {
      type: HalfFloatType,
      minFilter: LinearMipmapLinearFilter,
      generateMipmaps: true,
      magFilter: LinearFilter,
      depthBuffer: false,
    });
    light.map = this.pattern.texture;

    this.painter = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: {
          fromClip: { value: new Matrix4() },
          eye: { value: light.position },
          time: { value: 0 },
          planeX: { value: ROOM.leftX },
          opening: { value: new Vector4(WINDOW.minZ, WINDOW.minY, WINDOW.maxZ, WINDOW.maxY) },
          pane: { value: new Vector2(WINDOW.paneWidth, WINDOW.paneHeight) },
          bar: { value: WINDOW.bar },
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
          uniform float planeX;
          uniform vec4 opening;
          uniform vec2 pane;
          uniform float bar;
          varying vec2 vClip;
          ${NOISE}

          // The sun is 0.53 degrees wide; about 190 cm behind the window that blurs edges by 1.8 cm.
          const float PENUMBRA = 0.9;

          float slab(float x, float a, float b) {
            return smoothstep(a - PENUMBRA, a + PENUMBRA, x) - smoothstep(b - PENUMBRA, b + PENUMBRA, x);
          }

          void main() {
            vec4 p = fromClip * vec4(vClip, 1.0, 1.0);
            vec3 ray = p.xyz / p.w - eye;
            vec3 hit = eye + ray * ((planeX - eye.x) / ray.x);
            vec2 q = hit.zy;

            // Old crown glass: each pane bends the light a little and bunches it into faint streaks.
            vec2 cell = floor((q - opening.xy) / pane);
            vec2 ripple = vec2(noise(q * 0.09 + cell * 7.3), noise(q * 0.07 - cell * 4.1)) - 0.5;
            float streaks = noise(vec2(q.x * 0.16 + q.y * 0.05, q.y * 0.03) + cell * 3.7 + ripple * 2.0);
            q += ripple * 0.9;

            vec2 bars = abs(fract((q - opening.xy) / pane + 0.5) - 0.5) * pane;
            vec2 clear = smoothstep(bar * 0.5 - PENUMBRA, bar * 0.5 + PENUMBRA, bars);
            float light = clear.x * clear.y;
            light *= slab(q.x, opening.x + 2.0, opening.z - 2.0) * slab(q.y, opening.y + 2.0, opening.w - 2.0);
            light *= 0.93 + 0.14 * streaks;

            // A tree outside stirs over the outer panes, and leaves the middle of the desk alone.
            vec2 centre = (opening.xy + opening.zw) * 0.5 + vec2(0.0, pane.y * 0.5);
            float outer = smoothstep(0.55, 1.5, length((q - centre) / (pane * vec2(1.35, 1.5))));
            vec2 sway = vec2(sin(time * 0.31) + 0.5 * sin(time * 0.83), cos(time * 0.27)) * 1.6;
            float leaves = 0.65 * noise((q + sway) * 0.085) + 0.35 * noise((q + sway * 1.7) * 0.21 + 9.0);
            light *= 1.0 - outer * 0.85 * smoothstep(0.42, 0.62, leaves);

            gl_FragColor = vec4(vec3(light), 1.0);
          }`,
      }),
    );
    this.painter.frustumCulled = false;
  }

  get patternTexture() {
    return this.pattern.texture;
  }

  addTo(parent: Object3D): void {
    parent.add(this.light, this.light.target);
    this.light.updateMatrixWorld();
    this.light.target.updateMatrixWorld();
    this.light.shadow.updateMatrices(this.light);
    const camera = this.light.shadow.camera;
    this.painter.material.uniforms
      .fromClip!.value.copy(camera.matrixWorld)
      .multiply(camera.projectionMatrixInverse);
  }

  /** Has the program for `paint` made; resolves when it is ready. */
  async compile(renderer: WebGLRenderer): Promise<void> {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.pattern);
    const ready = renderer.compileAsync(this.painter, this.painterCamera);
    renderer.setRenderTarget(previous);
    await ready;
  }

  paint(renderer: WebGLRenderer, time: number): void {
    this.painter.material.uniforms.time!.value = time;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.pattern);
    renderer.render(this.painter, this.painterCamera);
    renderer.setRenderTarget(previous);
  }

  dispose(): void {
    this.light.dispose();
    this.pattern.dispose();
    this.painter.geometry.dispose();
    this.painter.material.dispose();
  }
}
