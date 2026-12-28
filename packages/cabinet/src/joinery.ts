import { Joiner } from '@turner/shelf/parts';
import {
  BufferGeometry,
  type BufferAttribute,
  Float32BufferAttribute,
  LatheGeometry,
  Vector2,
} from 'three';
import { CABINET, FACE, heightOf, TRAY } from './layout.ts';

/** A card in its holder on the face of a drawer, cm. */
export const CARD = { width: 25, height: 7.6, rim: 0.75 } as const;
/** Heights above the foot of a face. */
export const CARD_HEIGHT = 20.4;
const PULL_HEIGHT = 9.6;

/** One cabinet without its drawers. */
export function carcase(rows: number): BufferGeometry {
  const { width, depth, side, plinth, pitch, top, overhang } = CABINET;
  const half = width / 2;
  const height = heightOf(rows);
  const under = height - top;
  const j = new Joiner();
  for (const sign of [-1, 1]) {
    const [from, to] = sign < 0 ? [-half, -half + side] : [half - side, half];
    // Framed ends: a panel set back between stiles and rails.
    const inset = sign < 0 ? [from + 0.7, to] : [from, to - 0.7];
    j.board([inset[0]!, 1, 1], [inset[1]!, under, depth - 1], 1, 0.05);
    j.board([from, 0, 0], [to, under, 5.5], 1, 0.2);
    j.board([from, 0, depth - 5.5], [to, under, depth], 1, 0.2);
    j.board([from, under - 6.5, 5.5], [to, under, depth - 5.5], 2, 0.2);
    j.board([from, 3, 5.5], [to, plinth + 5.5, depth - 5.5], 2, 0.2);
  }
  j.board([-half + side, 0, 0], [half - side, under, 0.9], 1, 0.05);
  // Rails between the drawers, and a dust board behind each.
  for (let row = 0; row <= rows; row++) {
    const y = plinth + row * pitch;
    j.board([-half + side, y - 0.9, depth - 4], [half - side, y + 0.9, depth - 0.1], 0, 0.12);
    j.board([-half + side, y - 0.4, 0.9], [half - side, y + 0.3, depth - 4], 2, 0.05);
  }
  // A recessed plinth, and a top with rounded edges.
  j.board([-half + side, 0, depth - 4.4], [half - side, plinth - 0.8, depth - 2.2], 0, 0.1);
  j.board([-half, under, -0.2], [half, height, depth + overhang + FACE.thickness], 0, 0.75);
  return j.build();
}

/** The face of a drawer, its foot at the origin and its inside at z = 0. */
export function face(): BufferGeometry {
  const { width, height, thickness } = FACE;
  const half = width / 2;
  const j = new Joiner();
  j.board([-half, 0, 0], [half, height, thickness - 0.5], 0, 0.35);
  // The field is raised a little, with a bevel all round.
  j.board([-half + 1.5, 1.5, 0.2], [half - 1.5, height - 1.5, thickness], 0, 0.5);
  return j.build();
}

/** The tray behind a face, in the same frame. */
export function tray(): BufferGeometry {
  const { width, length, side, height, floor } = TRAY;
  const half = width / 2;
  const j = new Joiner();
  for (const sign of [-1, 1]) {
    const [from, to] = sign < 0 ? [-half - side, -half] : [half, half + side];
    j.board([from, floor - 0.6, -length], [to, floor + height, 0], 2, 0.15);
  }
  j.board([-half, floor - 0.6, -length], [half, floor + height - 1, -length + side], 0, 0.15);
  j.board([-half, floor - 0.5, -length + side], [half, floor, 0], 2, 0.02);
  return j.build();
}

/** Steel along both sides of a tray, and the rods that keep folders upright. */
export function runners(): BufferGeometry {
  const { width, length, side, height, floor } = TRAY;
  const half = width / 2;
  const j = new Joiner();
  for (const sign of [-1, 1]) {
    const x = sign * (half + side);
    const [from, to] = sign < 0 ? [x - 0.9, x] : [x, x + 0.9];
    j.board([from, 7.6, -length - 1], [to, 11.8, -0.4], 2, 0.12);
    j.board([from - 0.02, 9.2, -length - 1], [to + 0.02, 10.2, -0.4], 2, 0.2);
    const top = floor + height;
    j.rod(
      [sign * (half + side / 2), top + 0.1, -length + 0.6],
      [sign * (half + side / 2), top + 0.1, -0.2],
      0.32,
      8,
    );
  }
  return j.build();
}

/** The block behind the last folder; its foot is at the origin. */
export function follower(): BufferGeometry {
  const j = new Joiner();
  j.frame.makeRotationX(-0.1);
  j.board([-15.5, 0.2, -1.4], [15.5, 19.5, 0], 0, 0.25);
  return j.build();
}

/** Holder for a card with a cup pull below, in the frame of a face. */
export function hardware(): BufferGeometry {
  const j = new Joiner();
  const z = FACE.thickness;
  const { rim } = CARD;
  const [x, y] = [CARD.width / 2 + rim * 0.55, CARD.height / 2 + rim * 0.55];
  const at = (from: number, to: number, low: number, high: number, grain: 0 | 1) =>
    j.board([from, CARD_HEIGHT + low, z - 0.05], [to, CARD_HEIGHT + high, z + 0.34], grain, 0.13);
  at(-x, x, y - rim, y, 0);
  at(-x, x, -y, -y + rim, 0);
  at(-x, -x + rim, -y + rim, y - rim, 1);
  at(x - rim, x, -y + rim, y - rim, 1);
  for (const sign of [-1, 1]) {
    at(sign < 0 ? -x - 1.2 : x - 0.1, sign < 0 ? -x + 0.1 : x + 1.2, -0.7, 0.7, 0);
    j.rod([sign * (x + 0.6), CARD_HEIGHT, z], [sign * (x + 0.6), CARD_HEIGHT, z + 0.45], 0.3, 12);
  }
  return join([j.build(), cup()]);
}

/** A cup pull: a quarter of a flattened dome with a rolled lip, open below for the fingers. */
function cup(): BufferGeometry {
  const outline = [
    [0, 1],
    [0.25, 0.985],
    [0.5, 0.88],
    [0.72, 0.7],
    [0.88, 0.45],
    [0.965, 0.2],
    [1, 0],
    [1.02, -0.05],
    [1, -0.1],
    [0.96, -0.08],
    [0.92, 0.18],
    [0.83, 0.43],
    [0.67, 0.66],
    [0.46, 0.82],
    [0.22, 0.92],
    [0, 0.94],
  ].map(([r, h]) => new Vector2(r, h));
  const dome = new LatheGeometry(outline, 28, -Math.PI / 2, Math.PI);
  dome.scale(5.6, 3.7, 2.9);
  dome.translate(0, PULL_HEIGHT - 1.6, FACE.thickness - 0.02);
  dome.computeVertexNormals();
  const rim = new Joiner();
  // The flange that it is screwed on by.
  rim.board(
    [-6.6, PULL_HEIGHT - 1.7, FACE.thickness - 0.05],
    [6.6, PULL_HEIGHT - 0.5, FACE.thickness + 0.16],
    0,
    0.07,
  );
  return join([dome, rim.build()]);
}

/** Puts geometries of one material together. All that is kept is what plain metal needs. */
function join(parts: BufferGeometry[]): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  for (const part of parts) {
    const from = position.length / 3;
    const read = (name: string, into: number[]) => {
      const { array } = part.getAttribute(name) as BufferAttribute;
      for (const value of array) into.push(value);
    };
    read('position', position);
    read('normal', normal);
    for (const i of part.index!.array) index.push(from + i);
    part.dispose();
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}
