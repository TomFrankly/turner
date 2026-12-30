import {
  type BufferAttribute,
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  Group,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Raycaster,
  SphereGeometry,
  SpotLight,
  TubeGeometry,
  Vector3,
} from 'three';
import { brass, casedGlass, opal } from './lamp-materials.ts';
import { LampRoom } from './lamp-room.ts';
import { Spring } from './spring.ts';
import { merge, turned, worn } from './turning.ts';

/** The glass: half of a rounded box, open below. Half its length, its radius, and the height of its lower edge, cm. */
const SHADE = { half: 12.9, radius: 6.9, flat: 0.84, y: 29.5, z: 3.2, tilt: 0.16, square: 0.42 };
/** How far the glass goes on below its widest part, radians. */
const SKIRT = 0.16;
/**
 * From the hand on the chain until the switch clacks and the light changes, s. By then the chain is back up. It is what is
 * heard: `CHAIN` in the sounds of `@turner/reading` begins to let go after 0.2 s, and the clack is 0.12 s into that.
 */
export const CLACK = 0.32;
/** The hand draws the chain down, and lets it go, each from one time to another, s. */
const DRAWN = [0.03, 0.15] as const;
const BACK = [0.2, CLACK] as const;
/** How fast the bulb follows, 1/s. */
const BULB = 30;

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
 * toward +z. What it reflects is a room of its own: see `LampRoom`.
 */
export class BankersLamp extends Group {
  /** Lights what is in front of the lamp. In the scene also when it is off, as programs depend on the number of lights. */
  readonly light: SpotLight;
  #lent: Beam | undefined;
  #share = 1;
  readonly #beam: BankersLampOptions['beam'];
  /** What its brass and glass reflect, and what lies in its light may too. */
  readonly room = new LampRoom();
  readonly #brass = brass(this.room);
  readonly #glass = casedGlass(this.room);
  readonly #opal = opal(this.room);
  readonly #chain: Mesh;
  /** What is seen of it. */
  readonly #parts: Mesh[];
  /** Around the chain, which is too thin to be pointed at. */
  readonly #reach: Mesh;
  readonly #lit = new Spring(1);
  #on = true;
  /** Since the hand took hold of the chain, s. */
  #pulled = CLACK;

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
    const stand = add(merge(foot(), arm(), joint()), this.#brass);

    // None of these casts a shadow: they are below the light.
    const outside = add(merge(glazed(shade(0), 0), glazed(rim(), 1)), this.#glass, false);
    const inside = add(turnedInside(shade(0.28, [40, 20])), this.#opal, false);
    const mount = add(merge(hub(), endCap(-1), endCap(1), rail()), this.#brass, false);
    for (const part of [outside, inside, mount]) {
      part.position.set(0, SHADE.y, SHADE.z);
      part.rotation.x = SHADE.tilt;
    }
    this.#chain = add(chain(), this.#brass, false);
    this.#chain.position.set(8.2, SHADE.y - 1, SHADE.z + 2.2);

    this.#parts = [stand, outside, inside, mount, this.#chain];
    this.#reach = new Mesh(new CylinderGeometry(1.7, 1.7, 9.5, 8));
    this.#reach.position.copy(this.#chain.position).y -= 4.4;
    this.#reach.updateMatrix();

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

  /** Whether it is to burn, also while the chain is still being pulled. */
  get on(): boolean {
    return this.#on;
  }

  /** How brightly it burns just now, 0 to 1. */
  get level(): number {
    return this.#lit.value;
  }

  /** @param options.immediate without the time that it takes to go on or off */
  switch(on: boolean, options: { immediate?: boolean } = {}): void {
    if (options.immediate) {
      this.#pulled = CLACK;
      this.#hang();
      this.#lit.snap(on ? 1 : 0);
      this.#shine();
    } else if (on !== this.#on) this.#pulled = 0;
    this.#on = on;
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

  /**
   * Whether the pointer is on it.
   *
   * @param before how far away something else is there; only what is seen of the lamp in front of that counts
   */
  isHit(raycaster: Raycaster, before?: number): boolean {
    this.updateWorldMatrix(true, true);
    const [hit] = raycaster.intersectObjects(this.#parts, false);
    if (hit) return before === undefined || hit.distance < before;
    if (before !== undefined) return false;
    const reach = this.#reach;
    reach.matrixWorld.multiplyMatrices(this.matrixWorld, reach.matrix);
    return raycaster.intersectObject(reach, false).length > 0;
  }

  /** True while there is something new to see. */
  step(dt: number): boolean {
    const lit = this.#lit;
    if (lit.value === lit.goal && this.#pulled >= CLACK) return false;
    const before = Math.max(0, CLACK - this.#pulled);
    this.#pulled = Math.min(CLACK, this.#pulled + dt);
    this.#hang();
    lit.step(Math.min(dt, before), BULB);
    if (dt >= before) {
      lit.goal = this.#on ? 1 : 0;
      lit.step(dt - before, BULB);
    }
    if (Math.abs(lit.value - lit.goal) < 0.002) lit.snap();
    this.#shine();
    return true;
  }

  override updateMatrixWorld(force?: boolean): void {
    super.updateMatrixWorld(force);
    this.room.uniforms.toLamp.value.copy(this.matrixWorld).invert();
  }

  dispose(): void {
    this.light.dispose();
    this.traverse((object) => object instanceof Mesh && object.geometry.dispose());
    this.#reach.geometry.dispose();
    (this.#reach.material as MeshStandardMaterial).dispose();
    for (const material of [this.#brass, this.#glass, this.#opal]) material.dispose();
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

  #hang(): void {
    const { smoothstep } = MathUtils;
    const drawn = smoothstep(this.#pulled, ...DRAWN) - smoothstep(this.#pulled, ...BACK);
    this.#chain.position.y = SHADE.y - 1 - 1.1 * drawn;
  }

  #shine(): void {
    const level = this.#lit.value;
    this.light.intensity = this.#share * (this.#lent?.intensity ?? INTENSITY * level);
    this.room.uniforms.burning.value = level;
  }
}

/** Stepped, with felt under it, a dome that sweeps up into a ringed socket, and the turned half of the stem. */
function foot(): BufferGeometry {
  const felt = turned([
    [7.9, 0],
    [7.9, 0.2],
  ]);
  const { array } = felt.getAttribute('wear');
  for (let i = 0; i < array.length; i += 2) array[i] = 1.6;
  const plate = turned(
    [
      [7.9, 0.18, 0],
      [8.4, 0.2, 0.06],
      [8.4, 0.66, 0.2],
      [7.95, 0.72, 0.06],
      [7.85, 0.98, 0.1],
      [7.35, 1.02, 0.08],
      [7.3, 1.3, 0.22],
      [6.75, 1.36, 0.1],
      [6.7, 1.58, 0.12],
      [6.3, 1.6, 0.4],
      [3.5, 2.25, 1.2],
      [3.4, 2.62, 0.16],
      [2.85, 2.68, 0.1],
      [2.6, 2.9, 0.4],
      [1.5, 3.5, 1.2],
      [1.15, 4.9, 0.5],
      [1.2, 5.05, 0.05],
      [1.95, 5.1, 0.3],
      [1.95, 5.75, 0.3],
      [1.25, 5.8, 0.06],
      [1.1, 6.1, 0.1],
      [0.62, 6.3, 0.1],
      [0.6, 6.6],
    ],
    72,
  );
  const base = merge(felt, plate);
  base.scale(1.12, 1, 0.9);
  base.translate(0, 0, -4.6);
  const node = turned(
    [
      [0.55, 15.6],
      [0.6, 16.1, 0.05],
      [0.95, 16.15, 0.12],
      [0.95, 16.5, 0.12],
      [0.7, 16.55, 0.05],
      [0.75, 17, 0.4],
      [1.25, 18, 0.7],
      [0.75, 19, 0.4],
      [0.7, 19.4, 0.05],
      [0.95, 19.45, 0.12],
      [0.95, 19.8, 0.12],
      [0.6, 19.85, 0.05],
      [0.55, 20.4],
    ],
    24,
  );
  node.translate(0, 0, -5);
  return merge(base, node);
}

const TOP = SHADE.y + SHADE.radius * SHADE.flat;
/** Where the arm is jointed, behind the glass. */
const JOINT = new Vector3(0, TOP - 1.7, -5.05);

/** Up behind the glass and over it. */
function arm(): BufferGeometry {
  const path = new CatmullRomCurve3([
    new Vector3(0, 5.6, -4.6),
    new Vector3(0, 18, -5),
    new Vector3(0, TOP - 5, -5.2),
    new Vector3(0, TOP + 0.45, -3.4),
    new Vector3(0, TOP + 1.5, 0.2),
    new Vector3(0, TOP + 0.95, SHADE.z),
  ]);
  return worn(new TubeGeometry(path, 48, 0.52, 14));
}

/** A drum across the arm that the shade is tilted by, with a milled thumbscrew. */
function joint(): BufferGeometry {
  const drum = turned(
    [
      [0, -1.05],
      [0.95, -1.05, 0.12],
      [1.05, -0.8, 0.08],
      [1.05, 0.8, 0.08],
      [0.95, 1.05, 0.12],
      [0.45, 1.05, 0.05],
      [0.42, 1.45, 0.05],
      [0.8, 1.47, 0.08],
      [0.8, 1.95, 0.08],
      [0.35, 2.05, 0.1],
      [0, 2.1],
    ],
    48,
  );
  const position = drum.getAttribute('position');
  const normal = drum.getAttribute('normal');
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const radius = Math.hypot(x, z);
    if (y < 1.46 || y > 1.96 || radius < 0.7) continue;
    const milled = i % 2 ? 0.93 : 1.03;
    position.setXYZ(i, x * milled, y, z * milled);
    normal.setXYZ(i, normal.getX(i), normal.getY(i), normal.getZ(i));
  }
  drum.rotateZ(-Math.PI / 2);
  drum.translate(JOINT.x, JOINT.y, JOINT.z);
  return drum;
}

/** Holds the glass at its crown: a stepped plate, a collar for the arm, and a finial. */
function hub(): BufferGeometry {
  const crown = SHADE.radius * SHADE.flat;
  const plate = turned(
    [
      [2.35, -0.28],
      [2.35, 0.06, 0.09],
      [1.95, 0.12, 0.05],
      [1.9, 0.3, 0.1],
      [1.45, 0.36, 0.06],
      [1.15, 0.62, 0.35],
      [0.88, 0.75, 0.05],
      [0.88, 1.5, 0.12],
      [0.5, 1.55, 0.05],
      [0.42, 1.68, 0.05],
      [0.66, 1.8, 0.2],
      [0.52, 2.12, 0.25],
      [0, 2.24],
    ],
    40,
  );
  plate.scale(1, 1, 1);
  plate.translate(0, crown, 0);
  return plate;
}

/** A turned button at an end of the shade, over a pin that goes through the glass. */
function endCap(side: number): BufferGeometry {
  const cap = turned(
    [
      [1.05, -0.15],
      [1.05, 0.1, 0.08],
      [0.75, 0.16, 0.05],
      [0.62, 0.34, 0.12],
      [0.3, 0.38, 0.05],
      [0.3, 0.48, 0.04],
      [0.44, 0.6, 0.14],
      [0.3, 0.84, 0.18],
      [0, 0.9],
    ],
    24,
  );
  cap.rotateZ((-side * Math.PI) / 2);
  cap.translate(side * SHADE.half, 1.3, 0);
  return cap;
}

/** Along the lower edge of the glass at the back. */
function rail(): BufferGeometry {
  const z = -SHADE.radius - 0.28;
  const length = 2 * SHADE.half - 7;
  const bar = worn(new CylinderGeometry(0.2, 0.2, length, 10, 1, true));
  bar.rotateZ(Math.PI / 2);
  bar.translate(0, -0.6, z);
  const ends = [-1, 1].map((side) => {
    const ball = worn(new SphereGeometry(0.4, 14, 9));
    ball.translate((side * length) / 2, -0.6, z);
    return ball;
  });
  // Hooks that hold it to the glass.
  const hooks = [-1, 0, 1].map((side) => {
    const hook = worn(new TubeGeometry(HOOK, 8, 0.13, 6));
    hook.translate((side * length) / 3, 0, 0);
    return hook;
  });
  return merge(bar, ...ends, ...hooks);
}

const HOOK = new CatmullRomCurve3([
  new Vector3(0, -0.6, -SHADE.radius - 0.28),
  new Vector3(0, -1.32, -SHADE.radius - 0.1),
  new Vector3(0, -1.42, -SHADE.radius + 0.35),
  new Vector3(0, -0.9, -SHADE.radius + 0.62),
]);

/** Beads on a wire, and a small bell to pull; it hangs from the origin. */
function chain(): BufferGeometry {
  const [count, step] = [21, 0.34];
  const beads = Array.from({ length: count }, (_, i) => {
    const bead = worn(new SphereGeometry(0.15, 8, 5));
    bead.translate(0, -step * i, 0);
    return bead;
  });
  const wire = worn(new CylinderGeometry(0.04, 0.04, step * count, 5, 1, true), 0.6);
  wire.translate(0, (-step * count) / 2, 0);
  const bell = turned(
    [
      [0, -1.5],
      [0.55, -1.45, 0.05],
      [0.62, -1.3, 0.08],
      [0.4, -0.8, 0.6],
      [0.3, -0.35, 0.2],
      [0.16, -0.2, 0.08],
      [0.1, 0],
    ],
    18,
  );
  bell.translate(0, -step * count, 0);
  return merge(...beads, wire, bell);
}

/** Marks the edge of the glass, where the light in it comes out. */
function glazed(geometry: BufferGeometry, edge: number): BufferGeometry {
  return worn(geometry, edge);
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

function shade(inset: number, [columns, rows] = [72, 36]): BufferGeometry {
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
  return new TubeGeometry(new CatmullRomCurve3(points, true), 140, 0.24, 8, true);
}
