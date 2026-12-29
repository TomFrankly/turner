import {
  type BufferGeometry,
  Color,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Vector2,
} from 'three';

type Profile = [radius: number, along: number][];

/** Outlines from the nib, cm. */
const BODY: Profile = [
  [0.5, 3.9],
  [0.58, 4.6],
  [0.62, 7],
  [0.6, 9.6],
];
const CAP: Profile = [
  [0.6, 9.95],
  [0.56, 11.6],
  [0.46, 12.7],
  [0.3, 13.1],
  [0, 13.2],
];
const GRIP: Profile = [
  [0.3, 1.55],
  [0.36, 1.9],
  [0.46, 3.65],
];
const RINGS: Profile[] = [
  [
    [0.46, 3.62],
    [0.56, 3.66],
    [0.56, 3.9],
    [0.5, 3.95],
  ],
  [
    [0.6, 9.55],
    [0.67, 9.6],
    [0.67, 9.95],
    [0.6, 10],
  ],
];
const NIB: Profile = [
  [0, 0],
  [0.06, 0.05],
  [0.2, 0.75],
  [0.31, 1.3],
  [0.3, 1.8],
];

/** A fountain pen along z. The point of its nib is at the origin, and the rest of it toward +z. */
export class FountainPen extends Group {
  readonly #materials = {
    resin: new MeshStandardMaterial({ color: new Color(0.012, 0.022, 0.06), roughness: 0.16 }),
    grip: new MeshStandardMaterial({ color: new Color(0.008, 0.008, 0.01), roughness: 0.3 }),
    gold: new MeshStandardMaterial({
      color: new Color(0.83, 0.6, 0.28),
      metalness: 1,
      roughness: 0.25,
    }),
  };

  constructor() {
    super();
    this.name = 'pen';
    const add = (profile: Profile, material: MeshStandardMaterial) => {
      const mesh = new Mesh<BufferGeometry>(turned(profile), material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.add(mesh);
      return mesh;
    };
    const { resin, grip, gold } = this.#materials;
    add(BODY, resin);
    add(CAP, resin);
    add(GRIP, grip);
    for (const ring of RINGS) add(ring, gold);
    // Hammered flat.
    add(NIB, gold).scale.y = 0.4;
  }

  dispose(): void {
    for (const child of this.children) if (child instanceof Mesh) child.geometry.dispose();
    for (const material of Object.values(this.#materials)) material.dispose();
  }
}

function turned(profile: Profile): BufferGeometry {
  const geometry = new LatheGeometry(
    profile.map(([radius, along]) => new Vector2(radius, along)),
    24,
  );
  return geometry.rotateX(Math.PI / 2);
}
