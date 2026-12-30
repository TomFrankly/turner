import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { brass } from './lamp-materials.ts';
import { inLampRoom, LampRoom } from './lamp-room.ts';
import { merge, type Turn, turned, worn } from './turning.ts';

/** Outlines from the nib, cm. */
const BODY: Turn[] = [
  [0.5, 3.9],
  [0.565, 4.3, 2],
  [0.62, 7, 8],
  [0.6, 9.6],
];
const CAP: Turn[] = [
  [0.6, 9.95],
  [0.585, 11.3, 6],
  [0.49, 12.75, 1.5],
  [0.4, 12.78],
];
const GRIP: Turn[] = [
  [0.2, 1.52],
  [0.31, 1.55, 0.04],
  [0.35, 1.95, 1],
  [0.47, 3.65],
];
const FEED: Turn[] = [
  [0, 0.42],
  [0.1, 0.5, 0.05],
  [0.2, 1.3, 0.4],
  [0.24, 1.6],
];
const TRIM: Turn[][] = [
  // Between grip and barrel.
  [
    [0.44, 3.6],
    [0.56, 3.63, 0.05],
    [0.56, 3.76, 0.05],
    [0.5, 3.79, 0.03],
    [0.56, 3.82, 0.05],
    [0.56, 3.93, 0.05],
    [0.48, 3.96],
  ],
  // On the lip of the cap: a wide band between two narrow ones.
  [
    [0.58, 9.48],
    [0.655, 9.5, 0.04],
    [0.655, 9.58, 0.04],
    [0.61, 9.61, 0.03],
    [0.665, 9.64, 0.04],
    [0.665, 9.9, 0.04],
    [0.61, 9.93, 0.03],
    [0.65, 9.96, 0.04],
    [0.65, 10.04, 0.04],
    [0.58, 10.06],
  ],
  // The end.
  [
    [0.48, 12.72],
    [0.52, 12.74, 0.04],
    [0.52, 12.86, 0.05],
    [0.42, 12.9, 0.04],
    [0.38, 13.08, 0.2],
    [0, 13.18],
  ],
];
/** Half the width of the nib along its length, cm. */
const NIB = [
  [0, 0.035],
  [0.08, 0.05],
  [0.5, 0.15],
  [1, 0.29],
  [1.28, 0.34],
  [1.45, 0.31],
  [1.62, 0.27],
  [2, 0.26],
] as const;

/** A fountain pen along z. The point of its nib is at the origin, and the rest of it toward +z. */
export class FountainPen extends Group {
  readonly #materials: MeshStandardMaterial[];

  /** @param room what it reflects: that of the lamp beside it */
  constructor(room = new LampRoom()) {
    super();
    this.name = 'pen';
    const materials = {
      resin: resin(room),
      ebonite: resin(room, true),
      gold: brass(room, { fresh: true }),
      nib: engraved(room),
    };
    this.#materials = Object.values(materials);
    const add = (geometry: BufferGeometry, material: MeshStandardMaterial) => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.add(mesh);
    };
    const along = (outline: Turn[]) => turned(outline, 48).rotateX(Math.PI / 2);
    add(merge(along(BODY), along(CAP)), materials.resin);
    const feed = along(FEED).scale(1, 0.75, 1).translate(0, -0.09, 0);
    add(merge(along(GRIP), feed), materials.ebonite);
    add(merge(...TRIM.map(along), clip()), materials.gold);
    add(nib(), materials.nib);
  }

  dispose(): void {
    for (const child of this.children) if (child instanceof Mesh) child.geometry.dispose();
    for (const material of this.#materials) material.dispose();
  }
}

/** Sprung along the cap, with a ball at its end. */
function clip(): BufferGeometry {
  const path = new CatmullRomCurve3([
    new Vector3(0, 0.36, 12.82),
    new Vector3(0, 0.66, 12.7),
    new Vector3(0, 0.76, 12.2),
    new Vector3(0, 0.74, 11),
    new Vector3(0, 0.68, 10.35),
  ]);
  const bar = worn(new TubeGeometry(path, 40, 0.09, 12)).scale(1.35, 1, 1);
  const ball = worn(new SphereGeometry(0.15, 20, 14)).translate(0, 0.7, 10.3);
  return merge(bar, ball);
}

/** A sheet of gold, bent round the feed, seen from both sides. `wear.y` runs from -1 to 1 across it. */
function nib(): BufferGeometry {
  const [rows, columns] = [36, 16];
  const [position, wear, index]: number[][] = [[], [], []];
  const length = NIB.at(-1)![0];
  for (let i = 0; i <= rows; i++) {
    const z = (length * i) / rows;
    const next = Math.max(
      1,
      NIB.findIndex(([at]) => at >= z),
    );
    const [[z0, w0], [z1, w1]] = [NIB[next - 1]!, NIB[next]!];
    const half = w0 + ((w1 - w0) * (z - z0)) / (z1 - z0);
    for (let k = 0; k <= columns; k++) {
      const across = (2 * k) / columns - 1;
      const x = across * half;
      // An arch that flattens toward the point, which bends down to the paper.
      const arch = 0.34 * (half - (x * x) / half) * Math.min(1, z / 0.8);
      position!.push(x, 0.02 + 0.115 * Math.min(1, z / 1.5) + arch, z);
      wear!.push(0, across);
      if (i === 0 || k === columns) continue;
      const at = i * (columns + 1) + k;
      const below = at - columns - 1;
      index!.push(below, at, below + 1, at, at + 1, below + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position!), 3));
  geometry.setAttribute('wear', new BufferAttribute(new Float32Array(wear!), 2));
  geometry.setIndex(index!);
  geometry.computeVertexNormals();
  return geometry;
}

const PLACE = {
  vertex: 'attribute vec2 wear; varying vec2 vWear; varying vec3 vAt;',
  place: 'vWear = wear; vAt = position;',
};

/** Polished resin, deep blue with a drift of pearl below its surface; or the black of ebonite. */
function resin(room: LampRoom, black = false): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: black ? new Color(0.006, 0.006, 0.007) : new Color(0.006, 0.014, 0.05),
    roughness: black ? 0.2 : 0.06,
  });
  return inLampRoom(material, room, {
    name: `resin-${black}`,
    ...PLACE,
    fragment: 'varying vec2 vWear;\nvarying vec3 vAt;',
    color: black
      ? ''
      : /* glsl */ `
      // Flakes at two depths, which shift against each other with the eye.
      vec2 swirl = vec2(atan(vAt.y, vAt.x) * 0.8, vAt.z);
      vec2 shift = vec2(towards.z - towards.x, towards.x) * 0.16;
      float one = noise(swirl * vec2(2.6, 1.1) + noise(swirl * 1.7) * 2.6);
      float two = noise((swirl + shift) * vec2(4.6, 1.9) + 11.0 + noise(swirl * 2.3 + 5.0) * 2.0);
      float pearl = smoothstep(0.45, 0.85, one) * 0.7 + smoothstep(0.55, 0.9, two) * 0.5;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.085, 0.27), pearl);`,
  });
}

/** Gold with a slit, a breather hole and lines along its outline. */
function engraved(room: LampRoom): MeshStandardMaterial {
  const material = brass(room, { fresh: true });
  material.side = 2;
  const compile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('varying vec2 vWear;', 'varying vec2 vWear; varying vec3 vAt;')
      .replace('vWear = wear;', 'vWear = vec2(0.0); vAt = vec3(position.xz, wear.y);');
    shader.fragmentShader = shader.fragmentShader
      .replace('varying vec2 vWear;', 'varying vec2 vWear;\nvarying vec3 vAt;')
      .replace(
        'grain = 0.10',
        `float pixel = max(fwidth(vAt.x), 0.004);
        float hole = length(vAt.xy - vec2(0.0, 1.02));
        float slit = smoothstep(0.006 + pixel, 0.006, abs(vAt.x)) * step(vAt.y, 1.02);
        slit = max(slit, smoothstep(0.05 + pixel, 0.05, hole));
        float edge = 1.0 - abs(vAt.z);
        float cut = smoothstep(0.03, 0.0, abs(edge - 0.2)) + 0.8 * smoothstep(0.02, 0.0, abs(edge - 0.3));
        // A scroll on the shoulders.
        vec2 leaf = vec2(abs(vAt.x) - 0.12, vAt.y - 1.45);
        cut += smoothstep(0.25, 0.0, abs(sin(length(leaf) * 60.0 + atan(leaf.y, leaf.x)))) * step(length(leaf), 0.13);
        cut *= smoothstep(0.42, 0.6, vAt.y);
        diffuseColor.rgb *= (1.0 - 0.97 * slit) * (1.0 - 0.55 * clamp(cut, 0.0, 1.0));
        deep = max(deep, slit);
        grain = 0.25 * clamp(cut, 0.0, 1.0) + 0.10`,
      );
  };
  material.customProgramCacheKey = () => 'turner-lamp-nib';
  return material;
}
