import { coilOf, notebookBox, notebookDimensions } from '@turner/cover';
import type { Pose } from '@turner/shelf';
import {
  type Color,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MathUtils,
  Matrix4,
  type MeshDepthMaterial,
  type MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { flap, LAID, TRAITS } from './card.ts';
import { CABINET, FACE, FOLDER } from './layout.ts';
import type { Leaning } from './leaning.ts';
import { LEAVES } from './notes.ts';
import { stickerAt } from './drawer.ts';
import { during, pose } from './spots.ts';

// A folder on its way out of the drawer into the air above it, where it is opened. All of that follows one clock, which
// also runs backwards.

/** Seconds from the drawer until it hangs open, and back. */
export const CARRY = 1.35;
export const HOME = 1.05;
/** Shares of that time. */
const RISE = [0, 0.46] as const;
const ACROSS = [0.22, 0.8] as const;
const TURN = [0.2, 0.76] as const;
/** It gets as thick as the pile in it once it is out from between its neighbours, */
const SWELL = [0.24, 0.52] as const;
/** and is opened. */
const OPEN = [0.56, 0.92] as const;
/** The crease is let flat once the front is clear of the pile, */
const FLATTEN = [0.7, 0.92] as const;
/** and the pile is put straight. */
const STRAIGHTEN = [0.66, 1] as const;
/** From here on it can be used, though it has not quite come to rest. */
export const READY = 0.86;
/** The others are not seen in the folder before it is that far open, as share of the time. */
const THICK = 0.5;
/** How far it is lifted, so that it is clear of the drawer, cm. */
const HIGH = 37;
/** And how much further while it is turned, so that no corner of it touches that, cm. */
const LOFT = 6;
const ALOFT = [0.3, 0.95] as const;
/** From the back of the drawer it is stood up and drawn forward as it rises, to pass the faces above it. */
const STAND = [0, 0.2] as const;
const FORWARD = [0, 0.24] as const;
/** z of the nearest that it comes to those, cm. */
const NEAREST = CABINET.depth + FACE.thickness + 4;
/** Where the pile lies, from the crease: in the shut folder and in the open one. */
const PILE = { shut: 11.7, open: 12.2 };

export interface Page {
  width: number;
  height: number;
}
/** The list is as large as its side of the folder: beside the pile in a wide picture, or below it. */
export const PAGE: Record<'beside' | 'below', Page> = {
  beside: { width: 21.4, height: 22.4 },
  below: { width: 22.6, height: 22.8 },
};
/** From the crease to the middle of the list. */
const PAGE_AT = 12;

/** Back or front of a folder in its drawer, and its crease in the frame of the cabinets. */
export interface Flap extends Leaning {
  x: number;
  y: number;
  z: number;
}

/** How a folder is held at some moment, in the frame of the cabinets. */
export interface Hold {
  /** Of its back: the origin in the middle of the crease, y toward the tab and z toward the front. */
  back: Pose;
  /** Between back and front at the crease, cm, and the angle between them. */
  depth: number;
  angle: number;
  /** Height of the front as a share of what it is in a drawer. */
  front: number;
  /** 0 to 1: how thick the pile is, and how far it is turned to the reader. */
  swell: number;
  straight: number;
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
/** In the plane in which it hangs: its crease upright and its tab to the right, or its crease across. */
const open = {
  beside: new Quaternion().setFromAxisAngle(Z, -Math.PI / 2),
  below: new Quaternion(),
};
const hung = new Quaternion();
const upright = new Quaternion();
const target = new Vector3();

/**
 * @param t share of the way from the drawer until it hangs open
 * @param at back and front of the folder in its drawer
 * @param plane in which it hangs, with the middle of the crease at the origin: see `hangingAt`
 * @param pile height of the pile in it, cm
 */
export function holdAt(
  t: number,
  at: readonly [Flap, Flap],
  plane: Pose,
  list: 'beside' | 'below',
  pile: number,
  out: Hold = { back: pose(), depth: 0, angle: 0, front: 1, swell: 0, straight: 0 },
): Hold {
  const [behind, before] = at;
  const near = NEAREST - behind.z + Math.sin(behind.lean) * (HIGH + FOLDER.back);
  const stand = MathUtils.clamp(near / 4, 0, 1) * during(t, STAND);
  upright.setFromAxisAngle(X, -behind.lean * (1 - stand));
  out.back.quaternion
    .copy(upright)
    .slerp(hung.copy(plane.quaternion).multiply(open[list]), during(t, TURN));
  // Up along itself, between its neighbours, and then to its place.
  const up = HIGH * during(t, RISE);
  const forward = Math.max(0, NEAREST - behind.z) * during(t, FORWARD);
  out.back.position
    .set(behind.x, behind.y, behind.z + forward)
    .add(target.set(0, up, 0).applyQuaternion(upright))
    .lerp(plane.position, during(t, ACROSS));
  const aloft = during(t, ALOFT);
  out.back.position.y += 4 * LOFT * aloft * (1 - aloft);
  out.swell = during(t, SWELL);
  out.straight = during(t, STRAIGHTEN);
  out.depth =
    MathUtils.lerp(behind.foot - before.foot, pile + 0.3, out.swell) * (1 - during(t, FLATTEN));
  out.angle = MathUtils.lerp(
    MathUtils.lerp(behind.lean - before.lean, 0.02, out.swell),
    Math.PI,
    during(t, OPEN),
  );
  out.front = MathUtils.lerp(1, FOLDER.back / FOLDER.front, out.swell);
  return out;
}

/** Whether as many as are in a folder are to be seen in it, or only those that show in a drawer. */
export const isThick = (t: number): boolean => t > THICK;

const turned = new Quaternion();
const tilted = new Quaternion();
const thinnest = notebookBox(notebookDimensions(LEAVES.least));
const slope = thinnest.slope;
/** Where the coils touch the card, from the middle of the pile. */
const side = -thinnest.width / 2 + coilOf(notebookDimensions(LEAVES.least)).radius;

/** The plane of the pile. */
export function pileFrame(hold: Hold, list: 'beside' | 'below', out: Pose): Pose {
  const { back, straight } = hold;
  out.position
    .set(0, MathUtils.lerp(PILE.shut, PILE.open, straight), 0.04)
    .applyQuaternion(back.quaternion)
    .add(back.position);
  out.quaternion.copy(back.quaternion);
  if (list === 'beside')
    out.quaternion.multiply(turned.setFromAxisAngle(Z, (straight * Math.PI) / 2));
  // The coils keep one side of the pile up; covers come down to the card on the other.
  tilted.setFromAxisAngle(Y, slope * straight);
  out.position.add(target.set(side, 0, 0).applyQuaternion(out.quaternion));
  out.quaternion.multiply(tilted);
  out.position.sub(target.set(side, 0, 0).applyQuaternion(out.quaternion));
  return out;
}

export interface BinderParts {
  card: MeshStandardMaterial;
  cardShadow: MeshDepthMaterial;
}

const matrix = new Matrix4();
const front = new Matrix4();
const local = new Matrix4();
const ONE = new Vector3(1, 1, 1);
const right = new Vector3();
const above = new Vector3();
const out = new Vector3();

/** The folder itself while it is out of its drawer, with room for the list inside its front. */
export class Binder extends Group {
  /** The sheet of the list goes here: its middle, x to the right, y up the page. */
  readonly page = new Group();
  private readonly backs: InstancedMesh;
  /** The front, and the card at the crease between it and the back. */
  private readonly fronts: InstancedMesh;

  /**
   * @param tab a sheet of paper with what is written on the tab, which is disposed of with the binder
   * @param traits place of the tab, how far the card bows, and the number of the folder: see `flap`
   */
  constructor(
    parts: BinderParts,
    color: Color,
    private readonly tab: InstancedMesh,
    private readonly traits: readonly [number, number, number],
  ) {
    super();
    const mesh = (height: number, tabbed: boolean, count: number) => {
      const geometry = flap(height, tabbed);
      geometry.setAttribute(TRAITS, new InstancedBufferAttribute(new Float32Array(count * 3), 3));
      geometry.setAttribute(LAID, new InstancedBufferAttribute(new Float32Array(count), 1));
      const made = new InstancedMesh(geometry, parts.card, count);
      made.customDepthMaterial = parts.cardShadow;
      made.castShadow = made.receiveShadow = true;
      made.frustumCulled = false;
      for (let i = 0; i < count; i++) made.setColorAt(i, color);
      return made;
    };
    this.backs = mesh(FOLDER.back, true, 1);
    this.fronts = mesh(FOLDER.front, false, 2);
    this.page.matrixAutoUpdate = false;
    this.tab.frustumCulled = false;
    this.add(this.backs, this.fronts, this.tab, this.page);
  }

  hold({ back, depth, angle, front: tall, swell }: Hold, list: 'beside' | 'below'): void {
    const [tab, bow, own] = this.traits;
    // It is pressed flat by what lies on it.
    const bent = bow * (1 - swell);
    matrix.compose(back.position, back.quaternion, ONE);
    this.backs.setMatrixAt(0, matrix);
    this.tab.setMatrixAt(0, local.multiplyMatrices(matrix, stickerAt(tab, bent, local)));
    front.makeRotationX(angle).setPosition(0, 0, depth).premultiply(matrix);
    this.fronts.setMatrixAt(0, local.makeScale(1, tall, 1).premultiply(front));
    local
      .makeRotationX(Math.PI / 2)
      .multiply(new Matrix4().makeScale(1, Math.max(1e-4, depth / FOLDER.front), 1));
    this.fronts.setMatrixAt(1, local.premultiply(matrix));
    const { traits, laid } = this.attributes(this.backs);
    traits.setXYZ(0, tab, bent, own);
    laid.setX(0, swell);
    const others = this.attributes(this.fronts);
    others.traits.setXYZ(0, tab, bent, own);
    others.traits.setXYZ(1, tab, 0, own);
    for (const i of [0, 1]) others.laid.setX(i, swell);
    for (const each of [traits, laid, others.traits, others.laid]) each.needsUpdate = true;
    for (const each of [this.backs, this.fronts, this.tab]) each.instanceMatrix.needsUpdate = true;
    // On the inside of the front, upright once that is open.
    if (list === 'beside')
      local.makeBasis(right.set(0, -1, 0), above.set(-1, 0, 0), out.set(0, 0, -1));
    else local.makeBasis(right.set(1, 0, 0), above.set(0, -1, 0), out.set(0, 0, -1));
    this.page.matrix.copy(local.setPosition(0, PAGE_AT, -0.03)).premultiply(front);
  }

  dispose(): void {
    for (const mesh of [this.backs, this.fronts, this.tab]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.removeFromParent();
  }

  private attributes({ geometry }: InstancedMesh) {
    return {
      traits: geometry.getAttribute(TRAITS) as InstancedBufferAttribute,
      laid: geometry.getAttribute(LAID) as InstancedBufferAttribute,
    };
  }
}
