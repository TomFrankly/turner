import {
  FramebufferTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  type Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';

const VERTEX = /* glsl */ `
  varying vec2 at;
  void main() {
    at = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

/** Thirteen taps in overlapping boxes: halves a picture without shimmer. After Jimenez, SIGGRAPH 2014. */
const SHRINK = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 texel;
  varying vec2 at;
  vec3 tap(float x, float y) { return texture2D(source, at + texel * vec2(x, y)).rgb; }
  void main() {
    vec3 near = tap(-1., -1.) + tap(1., -1.) + tap(-1., 1.) + tap(1., 1.);
    vec3 cross = tap(-2., 0.) + tap(2., 0.) + tap(0., -2.) + tap(0., 2.);
    vec3 corners = tap(-2., -2.) + tap(2., -2.) + tap(-2., 2.) + tap(2., 2.);
    gl_FragColor = vec4(near * 0.125 + tap(0., 0.) * 0.125 + cross * 0.0625 + corners * 0.03125, 1.0);
  }`;

const COMPOSE = /* glsl */ `
  uniform sampler2D sharp;
  uniform sampler2D blurred;
  uniform sampler2D book;
  uniform vec2 texel;
  uniform float veil;
  uniform float opacity;
  varying vec2 at;

  // Khronos PBR Neutral, as in the study: paper and cover art keep the values they were painted with.
  vec3 neutral(vec3 color) {
    const float start = 0.8 - 0.04;
    float x = min(color.r, min(color.g, color.b));
    color -= x < 0.08 ? x - 6.25 * x * x : 0.04;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < start) return color;
    const float d = 1.0 - start;
    float newPeak = 1.0 - d * d / (peak + d - start);
    color *= newPeak / peak;
    return mix(color, vec3(newPeak), 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0));
  }

  vec3 encode(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  void main() {
    // The nine-tap tent hides the pixels of the small picture.
    vec3 soft = texture2D(blurred, at).rgb * 4.0;
    for (int i = 0; i < 8; i++) {
      vec2 d = vec2(i < 3 ? -1.0 : i < 5 ? 0.0 : 1.0, i == 0 || i == 3 || i == 5 ? -1.0 : i == 1 || i == 6 ? 0.0 : 1.0);
      soft += texture2D(blurred, at + d * texel).rgb * (d.x * d.y == 0.0 ? 2.0 : 1.0);
    }
    soft /= 16.0;
    vec3 behind = veil < 1.0 ? mix(texture2D(sharp, at).rgb, soft, min(1.0, veil * 1.6)) : soft;
    vec2 d = at - 0.5;
    behind *= 1.0 - veil * (0.5 + 0.3 * smoothstep(0.05, 0.5, dot(d, d)));

    vec4 page = texture2D(book, at);
    vec3 front = encode(clamp(neutral(page.rgb / max(page.a, 1e-4)), 0.0, 1.0));
    vec3 color = mix(behind, front, page.a * opacity);
    // Dither: the dimmed, blurred picture is all slow gradients.
    color += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 17.3) - 1.0) / 255.0;
    gl_FragColor = vec4(color, 1.0);
  }`;

/**
 * Lays a scene over whatever is already on the canvas, which is blurred and dimmed on the way. Once
 * that picture is fully behind its veil it is kept, and the host may stop drawing.
 */
export class Compositor {
  readonly #renderer: WebGLRenderer;
  readonly #front: WebGLRenderTarget;
  readonly #small: WebGLRenderTarget[];
  readonly #fixedSize: Vector2 | undefined;
  readonly #size = new Vector2();
  readonly #zero = new Vector2();
  readonly #quad = new Mesh(new PlaneGeometry(2, 2));
  readonly #camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #shrink = pass(SHRINK, { source: null, texel: new Vector2() });
  readonly #compose = pass(COMPOSE, {
    sharp: null,
    blurred: null,
    book: null,
    texel: new Vector2(),
    veil: 0,
    opacity: 1,
  });
  #sharp: FramebufferTexture | undefined;
  #kept = false;

  /**
   * @param options.size in pixels, for a trial; by default that of the canvas
   * @param options.samples against jagged edges of the book
   */
  constructor(
    renderer: WebGLRenderer,
    { size, samples = 4 }: { size?: Vector2; samples?: number },
  ) {
    this.#renderer = renderer;
    this.#fixedSize = size;
    this.#front = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      samples: Math.min(samples, renderer.capabilities.maxSamples),
    });
    this.#small = [0, 1, 2].map(() => new WebGLRenderTarget(1, 1, { depthBuffer: false }));
    this.#quad.frustumCulled = false;
  }

  /** Whether the picture behind has been kept, so that nobody need draw it again. */
  get kept(): boolean {
    return this.#kept;
  }

  /** The picture behind has changed, or will. */
  release(): void {
    this.#kept = false;
  }

  /** Has the programs made, without waiting for them; resolves when they are ready. */
  async compile(): Promise<void> {
    const renderer = this.#renderer;
    const target = renderer.getRenderTarget();
    const ready = [
      [this.#shrink, this.#small[0]!],
      [this.#compose, null],
    ].map(([material, to]) => {
      this.#quad.material = material as ShaderMaterial;
      renderer.setRenderTarget(to as WebGLRenderTarget | null);
      return renderer.compileAsync(this.#quad, this.#camera);
    });
    renderer.setRenderTarget(target);
    await Promise.all(ready);
  }

  /** `veil` runs from 0, the host's picture as it is, to 1. `opacity` is that of the scene in front. */
  render(
    scene: Scene,
    camera: PerspectiveCamera,
    { veil, opacity }: { veil: number; opacity: number },
  ): void {
    const renderer = this.#renderer;
    const { toneMapping, autoClear, shadowMap } = renderer;
    const shadows = shadowMap.enabled;
    const target = renderer.getRenderTarget();
    this.#resize();
    if (!this.#kept) {
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(this.#sharp!, this.#zero);
      this.#blur();
      this.#kept = veil === 1;
    }

    shadowMap.enabled = true;
    renderer.autoClear = true;
    const alpha = renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(this.#front);
    renderer.render(scene, camera);
    renderer.setClearAlpha(alpha);
    shadowMap.enabled = shadows;

    const { uniforms } = this.#compose;
    uniforms.sharp!.value = this.#sharp;
    uniforms.blurred!.value = this.#small[2]!.texture;
    uniforms.book!.value = this.#front.texture;
    uniforms.texel!.value.set(1 / this.#small[2]!.width, 1 / this.#small[2]!.height);
    uniforms.veil!.value = veil;
    uniforms.opacity!.value = opacity;
    renderer.autoClear = false;
    this.#draw(this.#compose, null);

    renderer.toneMapping = toneMapping;
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(target);
  }

  dispose(): void {
    this.#front.dispose();
    this.#sharp?.dispose();
    for (const target of this.#small) target.dispose();
    this.#quad.geometry.dispose();
    this.#shrink.dispose();
    this.#compose.dispose();
  }

  #blur(): void {
    let source: { texture: unknown; width: number; height: number } = {
      texture: this.#sharp,
      width: this.#size.x,
      height: this.#size.y,
    };
    for (const target of this.#small) {
      this.#shrink.uniforms.source!.value = source.texture;
      this.#shrink.uniforms.texel!.value.set(1 / source.width, 1 / source.height);
      this.#draw(this.#shrink, target);
      source = target;
    }
  }

  #draw(material: ShaderMaterial, target: WebGLRenderTarget | null): void {
    this.#quad.material = material;
    this.#renderer.setRenderTarget(target);
    this.#renderer.render(this.#quad, this.#camera);
  }

  #resize(): void {
    const size = this.#fixedSize ?? this.#renderer.getDrawingBufferSize(new Vector2());
    if (this.#sharp && size.equals(this.#size)) return;
    this.#size.copy(size);
    this.#sharp?.dispose();
    this.#sharp = new FramebufferTexture(size.x, size.y);
    this.#sharp.minFilter = this.#sharp.magFilter = LinearFilter;
    this.#front.setSize(size.x, size.y);
    this.#small.forEach((target, i) => {
      const by = 4 * 2 ** i;
      target.setSize(Math.max(1, Math.ceil(size.x / by)), Math.max(1, Math.ceil(size.y / by)));
    });
    this.#kept = false;
  }
}

function pass(fragmentShader: string, values: Record<string, unknown>): ShaderMaterial {
  return new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }])),
    vertexShader: VERTEX,
    fragmentShader,
  });
}
