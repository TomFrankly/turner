import {
  BackSide,
  Box2,
  type Camera,
  DoubleSide,
  FrontSide,
  HalfFloatType,
  InstancedMesh,
  type Material,
  Mesh,
  type MeshBasicMaterial,
  MeshDepthMaterial,
  type Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Points,
  type Scene,
  Texture,
  Vector2,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';

/**
 * Work to be done ahead of need, cut into pieces too short to be noticed. Where it yields a promise it goes on
 * when that has been kept.
 */
export type Preparation = Generator<Promise<unknown> | undefined, void>;

/** Does one preparation after another, as much as there is time for. */
export class Preparations {
  readonly #queue: { work: Preparation; done(error?: unknown): void }[] = [];
  #waiting = false;
  #disposed = false;

  /** Nothing is left to do, not even to wait for. */
  get finished(): boolean {
    return this.#queue.length === 0;
  }

  /** Resolves when the work has been done; rejects if it fails, which does not stop what comes after it. */
  add(work: Preparation): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#queue.push({ work, done: (error) => (error ? reject(error as Error) : resolve()) });
    });
  }

  /**
   * Works for about `budget` milliseconds: at least one piece, unless there is something to wait for. True if a
   * piece of work has been finished.
   */
  step(budget: number): boolean {
    const until = performance.now() + budget;
    let finished = false;
    do {
      const next = this.#queue[0];
      if (!next || this.#waiting) break;
      try {
        const { value, done } = next.work.next();
        if (done) {
          this.#queue.shift();
          next.done();
          finished = true;
        } else if (value) this.#wait(value);
      } catch (error) {
        this.#queue.shift();
        next.done(error);
      }
    } while (performance.now() < until);
    return finished;
  }

  dispose(): void {
    this.#disposed = true;
    for (const { work } of this.#queue.splice(0)) work.return();
  }

  #wait(promise: Promise<unknown>): void {
    this.#waiting = true;
    const go = () => {
      this.#waiting = false;
      if (this.#disposed) this.#queue.length = 0;
    };
    promise.then(go, go);
  }
}

/** Pixels sent at a time, about 1 MB: a millisecond or less. */
export const STRIP = 250_000;

/**
 * Sends the picture of a texture to the graphics card in strips. All at once, that of a page takes longer than a
 * frame lasts. The texture is not to be drawn before it is finished.
 */
export function* uploadInStrips(renderer: WebGLRenderer, texture: Texture): Preparation {
  const { width, height } = texture.image as { width: number; height: number };
  texture.anisotropy = Math.min(texture.anisotropy, renderer.capabilities.getMaxAnisotropy());
  if (width * height <= STRIP) {
    renderer.initTexture(texture);
    return;
  }
  const mipmaps = texture.generateMipmaps;
  texture.source.dataReady = false;
  renderer.initTexture(texture);
  texture.source.dataReady = true;
  // Copied from a texture that the renderer does not know, or it would copy on the card what is not there yet.
  const source = new Texture(texture.image);
  const rows = Math.max(1, Math.floor(STRIP / width));
  for (let y = 0; y < height; y += rows) {
    yield;
    const end = Math.min(height, y + rows);
    strip.min.set(0, y);
    strip.max.set(width, end);
    texture.generateMipmaps = mipmaps && end === height;
    renderer.copyTextureToTexture(source, texture, strip, corner.set(0, y));
  }
  texture.generateMipmaps = mipmaps;
}
const strip = new Box2();
const corner = new Vector2();

/** Sides that cast shadows, for those that are seen. */
const OPPOSITE = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };

/**
 * Has everything that is needed to draw `subject`, as it stands in `scene`, brought to the graphics card: textures,
 * programs, and the first use of each, which is when some drivers do the real work of compiling. The programs live
 * for as long as some material that uses them, so `subject` has to be kept. So does `scene`: shadows are drawn
 * before the lights of a frame are counted, with those of the frame before, and programs depend on the number; in
 * a new scene there are none at first.
 */
export function* warmUp(
  renderer: WebGLRenderer,
  subject: Object3D,
  scene: Scene,
  camera: Camera,
): Preparation {
  // One of each kind is enough.
  const kinds = new Map<string, Mesh>();
  subject.traverse((object) => {
    if (!(object instanceof Mesh || object instanceof Points)) return;
    const { material, customDepthMaterial } = object as Mesh<Mesh['geometry'], Material>;
    const kind = `${material.uuid} ${customDepthMaterial?.uuid}`;
    if (!kinds.has(kind)) kinds.set(kind, object as Mesh);
  });
  const meshes = [...kinds.values()];

  const textures = new Set<Texture>();
  for (const { material } of meshes) {
    for (const value of Object.values(material))
      if (value instanceof Texture && value.image && !value.isRenderTargetTexture)
        textures.add(value);
  }
  for (const texture of textures) {
    yield* uploadInStrips(renderer, texture);
    yield;
  }

  // Like the targets that lit scenes are drawn to, as far as programs and pipelines depend on that.
  const target = new WebGLRenderTarget(16, 16, {
    type: HalfFloatType,
    samples: Math.min(4, renderer.capabilities.maxSamples),
  });
  const aside = <T>(run: () => T): T => {
    const { autoClear, shadowMap } = renderer;
    const { enabled } = shadowMap;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.autoClear = shadowMap.enabled = true;
    try {
      return run();
    } finally {
      renderer.setRenderTarget(before);
      renderer.autoClear = autoClear;
      shadowMap.enabled = enabled;
    }
  };
  try {
    const compiled: Promise<unknown>[] = [];
    const cast = new Set<Material>();
    const compile = (mesh: Mesh) =>
      compiled.push(aside(() => renderer.compileAsync(mesh, camera, scene)));
    for (const mesh of meshes) {
      compile(mesh);
      yield;
      if (!mesh.castShadow) continue;
      const { map, side } = mesh.material as MeshBasicMaterial;
      const depth = (mesh.customDepthMaterial ?? likenessFor(renderer, mesh)) as MeshDepthMaterial;
      if (cast.has(depth)) continue;
      cast.add(depth);
      // Drawing shadows, the renderer adapts this material to each mesh in turn, but chooses the program by the first.
      depth.map = map ?? null;
      depth.side = OPPOSITE[side];
      compile(inMaterial(mesh, depth));
      yield;
    }
    yield Promise.all(compiled);

    for (const mesh of meshes) {
      aside(() => drawAlone(renderer, mesh, scene, camera));
      yield;
    }
  } finally {
    target.dispose();
  }
}

/**
 * For shadows the renderer has one material of its own, which it adapts to one mesh after another. Which of its
 * programs gets used depends on the order, so that a new one can turn up long after the first drawing. Materials like
 * it get those programs made, and keep them.
 */
function likenessFor(renderer: WebGLRenderer, mesh: Mesh): MeshDepthMaterial {
  let known = likenesses.get(renderer);
  if (!known) likenesses.set(renderer, (known = new Map()));
  const { map, side } = mesh.material as MeshBasicMaterial;
  const kind = `${mesh instanceof InstancedMesh} ${map?.channel} ${side}`;
  let likeness = known.get(kind);
  if (!likeness) {
    likeness = new MeshDepthMaterial({ map: map ?? null, side: OPPOSITE[side] });
    known.set(kind, likeness);
  }
  return likeness;
}
const likenesses = new WeakMap<WebGLRenderer, Map<string, MeshDepthMaterial>>();

/** The same mesh in another material, for as long as nobody draws it. */
function inMaterial(mesh: Mesh, material: Material): Mesh {
  if (!(mesh instanceof InstancedMesh)) return new Mesh(mesh.geometry, material);
  const twin = new InstancedMesh(mesh.geometry, material, 0);
  twin.instanceMatrix = mesh.instanceMatrix;
  twin.instanceColor = mesh.instanceColor;
  return twin;
}

/** Has every program made that the shadows in a scene may come to need. */
export function* prepareShadows(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
): Preparation {
  const cast = new Set<Material>();
  const meshes: Mesh[] = [];
  scene.traverse((object) => {
    if (!(object instanceof Mesh) || !object.castShadow || object.customDepthMaterial) return;
    const material = likenessFor(renderer, object as Mesh);
    if (cast.has(material)) return;
    cast.add(material);
    meshes.push(inMaterial(object as Mesh, material));
  });
  // Programs for the canvas would be others.
  const target = new WebGLRenderTarget(1, 1);
  for (const mesh of meshes) {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.compile(mesh, camera, scene);
    renderer.setRenderTarget(before);
    yield;
  }
  target.dispose();
}

function drawAlone(renderer: WebGLRenderer, mesh: Mesh, scene: Scene, camera: Camera): void {
  const hidden: Object3D[] = [];
  scene.traverse((object) => {
    if (!('material' in object) || object === mesh || !object.visible) return;
    // What hangs below it would vanish with it.
    if (object.getObjectById(mesh.id)) return;
    object.visible = false;
    hidden.push(object);
  });
  const { frustumCulled } = mesh;
  mesh.frustumCulled = false;
  try {
    renderer.render(scene, camera);
  } finally {
    mesh.frustumCulled = frustumCulled;
    for (const object of hidden) object.visible = true;
  }
}

/** Has the programs made for capturing the light in a scene, so that `captureEnvironment` need not wait for them. */
export function* prepareCapture(renderer: WebGLRenderer, scene: Scene): Preparation {
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  const ready = renderer.compileAsync(scene, new PerspectiveCamera());
  renderer.setRenderTarget(before);
  target.dispose();
  yield ready;
}

const generators = new WeakMap<WebGLRenderer, Map<number, PMREMGenerator>>();

/**
 * Captures the light in a small scene, as seen from its origin, for reflections. The programs for it are kept, as
 * another scene will want them later.
 */
export function captureEnvironment(
  renderer: WebGLRenderer,
  scene: Scene,
  { sigma = 0, near = 0.1, far = 100, size = 256 } = {},
): WebGLRenderTarget {
  let bySize = generators.get(renderer);
  if (!bySize) generators.set(renderer, (bySize = new Map()));
  let generator = bySize.get(size);
  if (!generator) bySize.set(size, (generator = new PMREMGenerator(renderer)));
  return generator.fromScene(scene, sigma, near, far, { size });
}
