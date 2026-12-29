import {
  BufferAttribute,
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DataTexture,
  Group,
  LatheGeometry,
  LinearFilter,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Raycaster,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Spring } from './spring.ts';

/** The glass: half of a rounded box, open below. Half its length, its radius, and the height of its lower edge, cm. */
const SHADE = { half: 13.4, radius: 6.9, flat: 0.84, y: 29.5, z: 3.2, tilt: 0.16, square: 0.42 };
/** How far the glass goes on below its widest part, radians. */
const SKIRT = 0.16;
/** Seconds for a tap on the chain. */
const TUG = 0.32;

const INTENSITY = 1650;
const DECAY = 1.5;

/** A light from somewhere else, in the space of the scene: cm, radians, and candela at this scale. */
export interface Beam {
  from: Vector3;
  to: Vector3;
  color: Color;
  intensity: number;
  angle: number;
  penumbra: number;
  decay: number;
  /** What casts shadows is no nearer to it and no further from it. */
  near: number;
  far: number;
}

export interface BankersLampOptions {
  /**
   * Where its light comes from and falls, in the space that the lamp stands in, whatever its own size. Best from above the
   * glass that throws it, and from nearer to what it falls on: from where the bulb is, the near side of a page would get
   * several times as much as the far side.
   */
  beam: Pick<Beam, 'from' | 'to' | 'near' | 'far'>;
  /** Pixels each way of its shadows. */
  shadowMap: number;
}

/**
 * A brass desk lamp under green glass, white inside. It stands at the origin with its foot at y = 0, and its light falls
 * toward +z. Its materials take their reflections from the scene.
 */
export class BankersLamp extends Group {
  /** Lights what is in front of the lamp. In the scene also when it is off, as programs depend on the number of lights. */
  readonly light: SpotLight;
  #lent: Beam | undefined;
  #share = 1;
  readonly #beam: BankersLampOptions['beam'];
  readonly #brass = new MeshStandardMaterial({
    color: new Color(0.68, 0.46, 0.2),
    metalness: 1,
    roughness: 0.27,
  });
  readonly #glass = new MeshStandardMaterial({
    color: new Color(0.008, 0.115, 0.058),
    roughness: 0.09,
    emissive: new Color(0.012, 0.3, 0.09),
    emissiveIntensity: 0,
    emissiveMap: glow(),
  });
  /** Too thin for highlights as sharp as those of the glass, which would be single pixels. */
  readonly #edge = new MeshStandardMaterial({
    color: new Color(0.008, 0.115, 0.058),
    roughness: 0.5,
    emissive: new Color(0.012, 0.3, 0.09),
    emissiveIntensity: 0,
  });
  readonly #milk = new MeshStandardMaterial({
    color: new Color(0.86, 0.82, 0.72),
    roughness: 0.6,
    emissive: new Color(1, 0.76, 0.46),
    emissiveIntensity: 0,
    // Faces seen from the side have depths at the edges of pixels that reach through the glass.
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 1,
  });
  readonly #chain: Mesh;
  /** Larger than the lamp, for fingers. */
  readonly #reach: Mesh[];
  readonly #lit = new Spring(1);
  #tug = 0;

  constructor(options: BankersLampOptions) {
    super();
    this.name = 'lamp';
    this.#beam = options.beam;
    const add = (geometry: BufferGeometry, material: MeshStandardMaterial, shadow = true) => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      this.add(mesh);
      return mesh;
    };
    add(merge(foot(), arm(), finial()), this.#brass);

    // None of these casts a shadow: they are below the light.
    const outside = add(shade(0), this.#glass, false);
    const edge = add(rim(), this.#edge, false);
    const inside = add(turnedInside(shade(0.28)), this.#milk, false);
    for (const part of [outside, edge, inside]) {
      part.position.set(0, SHADE.y, SHADE.z);
      part.rotation.x = SHADE.tilt;
    }
    this.#chain = add(chain(), this.#brass, false);
    this.#chain.position.set(8.2, SHADE.y - 1, SHADE.z + 2.2);

    const box = (width: number, height: number, y: number) => {
      const mesh = new Mesh(new CylinderGeometry(width / 2, width / 2, height, 8));
      mesh.position.y = y;
      mesh.updateMatrix();
      return mesh;
    };
    this.#reach = [box(2 * SHADE.half + 3, 14, SHADE.y + 2), box(14, SHADE.y, SHADE.y / 2)];

    const light = new SpotLight();
    light.castShadow = true;
    const { shadow } = light;
    shadow.mapSize.setScalar(options.shadowMap);
    shadow.bias = -0.0012;
    shadow.normalBias = 0.03;
    shadow.radius = 4;
    shadow.autoUpdate = false;
    shadow.needsUpdate = true;
    this.light = light;
    this.add(light, light.target);
    this.#aim();
    this.#shine();
  }

  get on(): boolean {
    return this.#lit.goal > 0;
  }

  /** How brightly it burns just now, 0 to 1. */
  get level(): number {
    return this.#lit.value;
  }

  /** @param options.immediate without the time that it takes to go on or off */
  switch(on: boolean, options: { immediate?: boolean } = {}): void {
    if (on !== this.on && !options.immediate) this.#tug = TUG;
    this.#lit.goal = on ? 1 : 0;
    if (options.immediate) this.#lit.snap();
    this.#shine();
  }

  /**
   * Lets its light, the only one here with shadows, serve as another one for as long as nobody looks at the lamp. Half
   * way there is no light from either. The glass glows as before.
   *
   * @param share 0 for a light of its own, 1 for that of `beam`
   */
  lend(beam: Beam, share: number): void {
    const lent = share > 0.5 ? beam : undefined;
    if (lent !== this.#lent) this.light.shadow.needsUpdate = true;
    this.#lent = lent;
    this.#aim();
    this.#share = Math.abs(1 - 2 * share);
    this.#shine();
  }

  /** Whether the pointer is on it. */
  isHit(raycaster: Raycaster): boolean {
    this.updateWorldMatrix(true, false);
    for (const part of this.#reach) {
      part.matrixWorld.multiplyMatrices(this.matrixWorld, part.matrix);
      if (raycaster.intersectObject(part, false).length > 0) return true;
    }
    return false;
  }

  /** True while there is something new to see. */
  step(dt: number): boolean {
    const lit = this.#lit;
    if (lit.value === lit.goal && this.#tug === 0) return false;
    lit.step(dt, 16);
    if (Math.abs(lit.value - lit.goal) < 0.002) lit.snap();
    this.#tug = Math.max(0, this.#tug - dt);
    this.#chain.position.y = SHADE.y - 1 - 1.1 * Math.sin((this.#tug / TUG) * Math.PI);
    this.#shine();
    return true;
  }

  dispose(): void {
    this.light.dispose();
    this.traverse((object) => object instanceof Mesh && object.geometry.dispose());
    for (const { geometry, material } of this.#reach) {
      geometry.dispose();
      (material as MeshStandardMaterial).dispose();
    }
    this.#glass.emissiveMap?.dispose();
    for (const material of [this.#brass, this.#glass, this.#edge, this.#milk]) material.dispose();
  }

  #aim(): void {
    const { light, parent } = this;
    const { camera } = light.shadow;
    const lent = this.#lent;
    if (lent) {
      this.updateWorldMatrix(true, false);
      this.worldToLocal(light.position.copy(lent.from));
      this.worldToLocal(light.target.position.copy(lent.to));
      light.color.copy(lent.color);
      ({ angle: light.angle, penumbra: light.penumbra, decay: light.decay } = lent);
      ({ near: camera.near, far: camera.far } = lent);
      return;
    }
    const { from, to, near, far } = this.#beam;
    this.updateWorldMatrix(true, false);
    for (const [object, place] of [
      [light, from],
      [light.target, to],
    ] as const) {
      object.position.copy(place);
      parent?.localToWorld(object.position);
      this.worldToLocal(object.position);
    }
    light.color.setRGB(1, 0.86, 0.67);
    [light.angle, light.penumbra, light.decay] = [0.74, 0.95, DECAY];
    [camera.near, camera.far] = [near, far];
  }

  #shine(): void {
    const level = this.#lit.value;
    this.light.intensity = this.#share * (this.#lent?.intensity ?? INTENSITY * level);
    this.#glass.emissiveIntensity = 0.55 * level;
    this.#edge.emissiveIntensity = 0.12 * level;
    this.#milk.emissiveIntensity = 2.4 * level;
  }
}

function merge(...parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

function foot(): BufferGeometry {
  const profile = [
    [0, 0],
    [8.2, 0],
    [8.4, 0.25],
    [8.3, 0.7],
    [7.7, 0.95],
    [7.5, 1.35],
    [6.6, 1.65],
    [3.6, 2.2],
    [2.1, 3],
    [1.35, 4.2],
    [1.25, 4.8],
    [1.6, 5.15],
    [1.6, 5.5],
    [1.05, 5.9],
    [0.7, 6.4],
  ].map(([x, y]) => new Vector2(x, y));
  // From the outside in, so that it faces outward.
  const geometry = new LatheGeometry(profile, 56);
  geometry.scale(1.12, 1, 0.9);
  geometry.translate(0, 0, -4.6);
  return geometry;
}

/** Up behind the glass and over it. */
function arm(): BufferGeometry {
  const top = SHADE.y + SHADE.radius * SHADE.flat;
  const path = new CatmullRomCurve3([
    new Vector3(0, 5.6, -4.6),
    new Vector3(0, 18, -5),
    new Vector3(0, top - 5, -5.2),
    new Vector3(0, top + 0.6, -3.4),
    new Vector3(0, top + 1.9, 0.2),
    new Vector3(0, top + 0.6, SHADE.z),
  ]);
  return new TubeGeometry(path, 48, 0.58, 14);
}

function finial(): BufferGeometry {
  const top = SHADE.y + SHADE.radius * SHADE.flat;
  const cap = new LatheGeometry(
    [
      [1.9, -0.35],
      [1.7, 0.1],
      [0.9, 0.45],
      [0.75, 0.9],
      [0, 1],
    ].map(([x, y]) => new Vector2(x, y)),
    28,
  );
  cap.translate(0, top, SHADE.z);
  const knob = new SphereGeometry(0.95, 24, 16);
  knob.translate(0, 18, -5);
  knob.scale(1, 1, 1);
  return merge(cap, knob);
}

/** A string of beads with a larger one at its end; it hangs from the origin. */
function chain(): BufferGeometry {
  const beads = Array.from({ length: 16 }, (_, i) => {
    const bead = new SphereGeometry(0.17, 8, 6);
    bead.translate(0, -0.42 * i, 0);
    return bead;
  });
  const end = new SphereGeometry(0.55, 16, 12);
  end.scale(1, 1.25, 1);
  end.translate(0, -0.42 * 16 - 0.4, 0);
  return merge(...beads, end);
}

const power = (value: number, exponent: number) => Math.sign(value) * Math.abs(value) ** exponent;

/** A point on the glass. `along` goes from end to end, `around` over it from back to front; both in radians. */
function onShade(along: number, around: number, inset: number, out: Vector3): Vector3 {
  const { half, radius, flat, square } = SHADE;
  const r = (radius - inset) * Math.max(0, Math.sin(along)) ** square;
  return out.set(
    -(half - inset) * power(Math.cos(along), square),
    r * Math.sin(around) * flat,
    -r * Math.cos(around),
  );
}

function shade(inset: number): BufferGeometry {
  const [columns, rows] = [56, 28];
  const geometry = new PlaneGeometry(1, 1, columns, rows);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const [u, v] = [uv.getX(i), uv.getY(i)];
    const along = u * Math.PI;
    const around = MathUtils.lerp(Math.PI + SKIRT, -SKIRT, v);
    onShade(along, around, inset, p);
    position.setXYZ(i, p.x, p.y, p.z);
    const { half, radius, flat, square } = SHADE;
    const [c, s] = [Math.cos(along), Math.max(0, Math.sin(along))];
    p.set(
      -power(c, 2 - square) / half,
      (s ** (2 - square) * Math.sin(around)) / (radius * flat),
      (-(s ** (2 - square)) * Math.cos(around)) / radius,
    ).normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
  }
  return geometry;
}

function turnedInside(geometry: BufferGeometry): BufferGeometry {
  const index = geometry.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const first = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, first);
  }
  const normal = geometry.getAttribute('normal') as BufferAttribute;
  for (let i = 0; i < normal.count; i++)
    normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return geometry;
}

/** The rounded edge of the glass. */
function rim(): BufferGeometry {
  const points: Vector3[] = [];
  const steps = 40;
  for (const front of [true, false])
    for (let i = 0; i < steps; i++) {
      const along = ((front ? i + 0.5 : steps - i - 0.5) / steps) * Math.PI;
      points.push(onShade(along, front ? Math.PI + SKIRT : -SKIRT, 0.14, new Vector3()));
    }
  return new TubeGeometry(new CatmullRomCurve3(points, true), 160, 0.25, 8, true);
}

/** Where the bulb shines through the glass: most in the middle, least at the edges. */
function glow(): DataTexture {
  const [width, height] = [64, 32];
  const data = new Uint8Array(4 * width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const along = Math.cos(((x + 0.5) / width) * Math.PI);
      const over = Math.sin(((y + 0.5) / height) * Math.PI);
      const level = (0.1 + 0.9 * Math.exp(-((along / 0.55) ** 2))) * (0.22 + 0.78 * over ** 1.8);
      data.fill(Math.round(255 * level ** (1 / 2.2)), 4 * (y * width + x), 4 * (y * width + x) + 3);
      data[4 * (y * width + x) + 3] = 255;
    }
  const texture = new DataTexture(data, width, height);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
