import {
  FramebufferTexture,
  LinearFilter,
  MathUtils,
  Matrix3,
  Matrix4,
  Mesh,
  OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from 'three';

const VERTEX = /* glsl */ `
  varying vec2 at;
  void main() {
    at = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D live;
  uniform sampler2D still;
  uniform sampler2D stillBook;
  /** Half the width and height of the view at a distance of 1, now and in the kept picture. */
  uniform vec2 lens;
  uniform vec2 stillLens;
  uniform mat3 toStill;
  uniform mat4 toBefore;
  uniform mat4 toBook;
  uniform vec3 bookHalf;
  uniform float distance;
  uniform float exposure;
  uniform float share;
  uniform float bookShare;
  uniform bool plain;
  uniform mat4 bookToStill;
  /** Of the light on the book, by which that in the one room is brought closer to that in the other. */
  uniform float liveGain;
  uniform float stillGain;
  varying vec2 at;

  const int SAMPLES = 14;

  vec3 decode(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
  vec3 encode(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
  vec3 rayAt(vec2 p) { return vec3((p * 2.0 - 1.0) * lens, -1.0); }

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  /** Whether the book is seen there; "hit" is where on it, in its own space. */
  bool onBook(vec2 p, out vec3 hit) {
    vec3 origin = toBook[3].xyz;
    vec3 along = mat3(toBook) * rayAt(p);
    vec3 inverted = 1.0 / along;
    vec3 a = (-bookHalf - origin) * inverted;
    vec3 b = (bookHalf - origin) * inverted;
    vec3 near = min(a, b);
    vec3 far = max(a, b);
    float enter = max(max(near.x, near.y), near.z);
    hit = origin + enter * along;
    return enter < min(min(far.x, far.y), far.z);
  }

  /** The room about the book: the live picture, and over it what is left of the other. */
  vec3 room(vec2 p) {
    vec3 color = decode(texture2D(live, p).rgb);
    if (share >= 1.0) return color;
    vec3 ray = toStill * rayAt(p);
    vec2 there = ray.xy / max(1e-3, -ray.z) / stillLens;
    // Its edge is hard while it still fills the frame, and softens as it moves off.
    vec2 inside = smoothstep(vec2(1.0), vec2(1.0 - 0.45 * min(1.0, 0.01 + 3.0 * share)), abs(there));
    inside *= step(ray.z, -0.05);
    vec3 before = decode(texture2D(still, there * 0.5 + 0.5).rgb);
    return mix(color, before, inside.x * inside.y * (1.0 - share));
  }

  void main() {
    if (plain) {
      vec3 color = mix(decode(texture2D(stillBook, at).rgb), decode(texture2D(live, at).rgb), share);
      gl_FragColor = vec4(encode(color), 1.0);
      return;
    }
    vec3 hit;
    if (onBook(at, hit)) {
      vec3 color = decode(texture2D(live, at).rgb) * liveGain;
      if (bookShare < 1.0) {
        // The same spot of the cover, which was elsewhere in the kept picture if the hand has moved.
        vec3 there = (bookToStill * vec4(hit, 1.0)).xyz;
        vec2 p = there.xy / max(1e-3, -there.z) / stillLens * 0.5 + 0.5;
        color = mix(decode(texture2D(stillBook, p).rgb) * stillGain, color, bookShare);
      }
      gl_FragColor = vec4(encode(color), 1.0);
      return;
    }
    vec3 ray = rayAt(at);
    vec4 before = toBefore * vec4(ray * distance, 1.0);
    vec2 moved = at - (before.xy / max(1e-3, -before.z) / lens * 0.5 + 0.5);
    moved *= exposure;
    moved *= min(1.0, 0.35 / max(1e-5, length(moved)));
    vec3 sum = room(at);
    float count = 1.0;
    float start = hash(gl_FragCoord.xy) - 0.5;
    for (int i = 0; i < SAMPLES; i++) {
      vec2 p = at + moved * ((float(i) + 0.5 + start) / float(SAMPLES) - 0.5);
      // Whatever the book hides must not be smeared out from behind it, nor the book itself.
      if (p != clamp(p, 0.0, 1.0) || onBook(p, hit)) continue;
      sum += room(p);
      count += 1.0;
    }
    gl_FragColor = vec4(encode(sum / count), 1.0);
  }`;

/** Time for which a turning head sees the room smeared, s, whatever the rate of frames. */
const EXPOSURE = 1 / 36;

export interface CrossingFrame {
  camera: PerspectiveCamera;
  /** Where that camera was in the frame before, in the same world, and how long ago. */
  before: Matrix4;
  dt: number;
  /** The box that the book fills, from the camera's space to its own, and half its size. */
  toBook: Matrix4;
  bookHalf: Vector3;
  /** Of the light on the book. */
  gain: number;
  /** How far off the things in the room are, cm. */
  distance: number;
  /** Of the picture on the canvas as against the one kept: 0 to 1. */
  share: number;
  /** Nothing moves: the one picture simply dissolves into the other, book and all. */
  plain: boolean;
}

/**
 * What a turn of the head does to the picture on the canvas: the room is smeared, the book in the hand stays
 * sharp. In the middle of it one room can give way to another. The last picture of the one is kept and goes
 * on turning with the eye, and the other comes into view behind its edge.
 */
export class Crossing {
  readonly #renderer: WebGLRenderer;
  readonly #quad: Mesh<PlaneGeometry, ShaderMaterial>;
  readonly #camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #size = new Vector2();
  readonly #zero = new Vector2();
  #pictures: { live: FramebufferTexture; still: FramebufferTexture; stillBook: FramebufferTexture };
  /** Orientation and lens of the eye that saw the picture kept. */
  #kept: { turn: Matrix4; lens: Vector2; toBook: Matrix4; gain: number } | undefined;

  constructor(renderer: WebGLRenderer) {
    this.#renderer = renderer;
    renderer.getDrawingBufferSize(this.#size);
    this.#pictures = this.#createPictures();
    const values: Record<string, unknown> = {
      live: null,
      still: null,
      stillBook: null,
      lens: new Vector2(),
      stillLens: new Vector2(1, 1),
      toStill: new Matrix3(),
      toBefore: new Matrix4(),
      toBook: new Matrix4(),
      bookHalf: new Vector3(),
      distance: 100,
      exposure: 0,
      share: 1,
      bookShare: 1,
      plain: false,
      bookToStill: new Matrix4(),
      liveGain: 1,
      stillGain: 1,
    };
    this.#quad = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: Object.fromEntries(
          Object.entries(values).map(([name, value]) => [name, { value }]),
        ),
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
      }),
    );
    this.#quad.frustumCulled = false;
  }

  /** Whether there is a picture of the other room. */
  get kept(): boolean {
    return this.#kept !== undefined;
  }

  /**
   * Keeps the room on the canvas.
   *
   * @param turn from the eye's space to the world of both rooms
   * @param book the box that it fills, from the eye's space to its own, and the gain of the light on it
   * @param draw puts the room on the canvas, with the book in the hand or without
   */
  keep(
    camera: PerspectiveCamera,
    turn: Matrix4,
    book: { toBook: Matrix4; gain: number },
    draw: (book: boolean) => void,
  ): void {
    this.#fit();
    draw(false);
    this.#copy(this.#pictures.still);
    draw(true);
    this.#copy(this.#pictures.stillBook);
    this.#kept = {
      turn: turn.clone(),
      lens: lensOf(camera, new Vector2()),
      toBook: book.toBook.clone(),
      gain: book.gain,
    };
  }

  release(): void {
    this.#kept = undefined;
  }

  /** Has its program made; resolves when that is ready. */
  async compile(): Promise<void> {
    const target = this.#renderer.getRenderTarget();
    this.#renderer.setRenderTarget(null);
    const ready = this.#renderer.compileAsync(this.#quad, this.#camera);
    this.#renderer.setRenderTarget(target);
    await ready;
  }

  /** Gives back the memory for pictures until the next turn. */
  rest(): void {
    this.release();
    for (const picture of Object.values(this.#pictures)) picture.dispose();
  }

  /** @param turn from the eye's space to the world of both rooms */
  render(frame: CrossingFrame, turn: Matrix4): void {
    this.#fit();
    this.#copy(this.#pictures.live);
    const { camera, before, dt, share } = frame;
    const uniforms = this.#quad.material.uniforms;
    const kept = this.#kept;
    uniforms.live!.value = this.#pictures.live;
    uniforms.still!.value = this.#pictures.still;
    uniforms.stillBook!.value = this.#pictures.stillBook;
    lensOf(camera, uniforms.lens!.value);
    uniforms.toBefore!.value.copy(before).invert().multiply(turn);
    uniforms.toBook!.value.copy(frame.toBook);
    uniforms.bookHalf!.value.copy(frame.bookHalf);
    uniforms.distance!.value = frame.distance;
    uniforms.exposure!.value = dt > 0 ? EXPOSURE / dt : 0;
    uniforms.share!.value = uniforms.bookShare!.value = kept ? share : 1;
    uniforms.liveGain!.value = frame.gain;
    uniforms.plain!.value = kept !== undefined && frame.plain;
    if (kept) {
      uniforms.stillLens!.value.copy(kept.lens);
      uniforms.bookToStill!.value.copy(kept.toBook).invert();
      uniforms.stillGain!.value = kept.gain;
      uniforms.toStill!.value.setFromMatrix4(scratch.copy(kept.turn).invert().multiply(turn));
      uniforms.bookShare!.value = MathUtils.smoothstep(share, 0, 1);
    }
    const renderer = this.#renderer;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(this.#quad, this.#camera);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    for (const picture of Object.values(this.#pictures)) picture.dispose();
    this.#quad.geometry.dispose();
    this.#quad.material.dispose();
  }

  #copy(to: FramebufferTexture): void {
    this.#renderer.setRenderTarget(null);
    this.#renderer.copyFramebufferToTexture(to, this.#zero);
  }

  #fit(): void {
    const size = this.#renderer.getDrawingBufferSize(new Vector2());
    if (size.equals(this.#size)) return;
    this.#size.copy(size);
    for (const picture of Object.values(this.#pictures)) picture.dispose();
    this.#pictures = this.#createPictures();
    this.#kept = undefined;
  }

  #createPictures() {
    const create = () => {
      const picture = new FramebufferTexture(this.#size.x, this.#size.y);
      picture.minFilter = picture.magFilter = LinearFilter;
      return picture;
    };
    return { live: create(), still: create(), stillBook: create() };
  }
}

function lensOf(camera: PerspectiveCamera, out: Vector2): Vector2 {
  const y = Math.tan(MathUtils.degToRad(camera.fov / 2));
  return out.set(y * camera.aspect, y);
}

const scratch = new Matrix4();
