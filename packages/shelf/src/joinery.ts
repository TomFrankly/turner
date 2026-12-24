import type { BookcaseSpec } from '@turner/core';
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';

/** Heights and widths that follow from a specification, cm. */
export interface CaseMetrics {
  /** Outside width of the carcase. */
  width: number;
  /** Top surface of each shelf. */
  floors: number[];
  /** Top of the carcase, where the frieze begins. */
  carcase: number;
  /** Top of the cornice. */
  height: number;
  depth: number;
}

export const FRIEZE = 7.5;
const CORNICE = 8.4;
/** How far the cornice stands out. */
export const CORNICE_REACH = 5.2;
const BACK = { from: -0.45, to: 0.2 } as const;

export function measure(spec: BookcaseSpec): CaseMetrics {
  const floors: number[] = [];
  let y = spec.plinth;
  for (const height of spec.shelfHeights) {
    floors.push(y);
    y += height + spec.board;
  }
  return {
    width: spec.shelfWidth + 2 * spec.board,
    floors,
    carcase: y,
    height: y + FRIEZE + CORNICE,
    depth: spec.shelfDepth,
  };
}

type Axis = 0 | 1 | 2;
type Triple = [number, number, number];

/** Outline of a moulding: distance out from the surface, height, and whether the edge there is sharp. */
type Profile = [out: number, up: number, sharp?: boolean][];

/**
 * Collects timbers into one geometry. Texture coordinates are in centimetres along and across the grain,
 * each piece cut from its own part of the board.
 */
export class Joiner {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly tone: number[] = [];
  private readonly index: number[] = [];
  private pieces = 0;
  private readonly at = new Vector3();

  /** Placed in this frame from here on. */
  readonly frame = new Matrix4();

  /** A squared timber with eased edges. */
  board(min: Triple, max: Triple, grain: Axis, ease = 0.12): this {
    const [offsetU, offsetV, tone] = this.cut();
    const e = Math.min(ease, ...min.map((low, i) => (max[i]! - low) * 0.45));
    const corner = (axis: Axis, sign: number, s: number, t: number, sunk: number): number => {
      const p: Triple = [0, 0, 0];
      const [a, b] = others(axis);
      p[axis] = sign > 0 ? max[axis] - sunk : min[axis] + sunk;
      p[a] = s > 0 ? max[a] - (e - sunk) : min[a] + (e - sunk);
      p[b] = t > 0 ? max[b] - (e - sunk) : min[b] + (e - sunk);
      const n: Triple = [0, 0, 0];
      n[axis] = sign;
      const along = axis === grain ? a : grain;
      const across = 3 - axis - along;
      return this.vertex(p, n, p[along]! + offsetU, p[across]! + offsetV, tone);
    };
    // Six faces, each inset by the easing, joined by strips along the twelve edges.
    const faces = new Map<string, number>();
    for (const axis of [0, 1, 2] as const) {
      for (const sign of [-1, 1]) {
        const ring = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([s, t]) => {
          const vertex = corner(axis, sign, s!, t!, 0);
          const [a, b] = others(axis);
          const key: number[] = [0, 0, 0];
          key[axis] = sign;
          key[a] = s!;
          key[b] = t!;
          faces.set(`${axis}:${key}`, vertex);
          return vertex;
        }) as [number, number, number, number];
        this.facing(ring);
      }
    }
    if (e < 0.02) return this;
    for (const axis of [0, 1, 2] as const) {
      const [a, b] = others(axis);
      for (const s of [-1, 1]) {
        for (const t of [-1, 1]) {
          const end = (value: number, face: Axis) => {
            const key: number[] = [0, 0, 0];
            key[axis] = value;
            key[a] = s;
            key[b] = t;
            return faces.get(`${face}:${key}`)!;
          };
          this.facing([end(-1, a), end(1, a), end(1, b), end(-1, b)]);
        }
      }
    }
    return this;
  }

  /**
   * Runs a moulding along a path in the horizontal plane, mitred at its corners. The surface it is planted
   * on lies to the left of the direction of travel, so that the moulding stands out to the right.
   */
  moulding(profile: Profile, path: [x: number, z: number][], y: number, closed = false): this {
    return this.sweep(profile, path, closed, (across, out, along) => [across, y + out, along]);
  }

  /** A moulding planted on a wall facing +z, around a rectangle. */
  panel(profile: Profile, x: number, y: number, width: number, height: number, z: number): this {
    const path: [number, number][] = [
      [x, y],
      [x, y + height],
      [x + width, y + height],
      [x + width, y],
    ];
    // Taken backwards, as here the profile stands up from the wall where a moulding's runs up along it.
    const reversed = [...profile].reverse();
    return this.sweep(reversed, path, true, (across, out, along) => [across, along, z + out]);
  }

  private sweep(
    profile: Profile,
    path: [number, number][],
    closed: boolean,
    place: (across: number, up: number, along: number) => Triple,
  ): this {
    const count = path.length;
    const direction = (i: number): [number, number] => {
      const [p, q] = [path[(i + count) % count]!, path[(i + 1) % count]!];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      return [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
    };
    // To the right of the direction of travel in (x, z), seen from above.
    const right = ([x, z]: [number, number]): [number, number] => [-z, x];
    const legs = closed ? count : count - 1;
    for (let leg = 0; leg < legs; leg++) {
      const [offsetU, offsetV, tone] = this.cut();
      const from = path[leg]!;
      const to = path[(leg + 1) % count]!;
      const way = direction(leg);
      const out = right(way);
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      // At a mitre the moulding is longer on the outside of the corner.
      const mitre = (neighbour: [number, number] | null) => {
        if (!neighbour) return 0;
        const other = right(neighbour);
        const turn = 1 + out[0] * other[0] + out[1] * other[1];
        return (other[0] * way[0] + other[1] * way[1]) / turn;
      };
      const first = mitre(closed || leg > 0 ? direction(leg - 1) : null);
      const last = mitre(closed || leg < legs - 1 ? direction(leg + 1) : null);
      let girth = 0;
      for (let i = 0; i + 1 < profile.length; i++) {
        const [p, q] = [profile[i]!, profile[i + 1]!];
        const run = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const at = (point: Profile[number], end: 0 | 1, k: number): number => {
          const along = end ? length + point[0] * last : point[0] * first;
          const [nOut, nUp] = profileNormal(profile, i, k);
          const x = from[0] + way[0] * along + out[0] * point[0];
          const z = from[1] + way[1] * along + out[1] * point[0];
          const position = place(x, point[1], z);
          const base = place(0, 0, 0);
          const tip = place(out[0] * nOut, nUp, out[1] * nOut);
          const normal = tip.map((value, axis) => value - base[axis]!) as Triple;
          return this.vertex(
            position,
            normal,
            along + offsetU,
            girth + (k ? run : 0) + offsetV,
            tone,
          );
        };
        this.facing([at(p, 0, 0), at(p, 1, 0), at(q, 1, 1), at(q, 0, 1)]);
        girth += run;
      }
    }
    return this;
  }

  /** A turned rod between two points. */
  rod(from: Triple, to: Triple, radius: number, sides = 10): this {
    const [offsetU, offsetV, tone] = this.cut();
    const [a, b] = [new Vector3(...from), new Vector3(...to)];
    const way = b.clone().sub(a);
    const length = way.length();
    way.normalize();
    const p = Math.abs(way.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    p.cross(way).normalize();
    const q = way.clone().cross(p);
    const ring = (end: Vector3, along: number) =>
      Array.from({ length: sides + 1 }, (_, i) => {
        const angle = (i / sides) * Math.PI * 2;
        const n = p.clone().multiplyScalar(Math.cos(angle)).addScaledVector(q, Math.sin(angle));
        const at = end.clone().addScaledVector(n, radius);
        return this.vertex(
          at.toArray(),
          n.toArray(),
          along + offsetU,
          angle * radius + offsetV,
          tone,
        );
      });
    const [low, high] = [ring(a, 0), ring(b, length)];
    for (let i = 0; i < sides; i++) this.facing([low[i]!, low[i + 1]!, high[i + 1]!, high[i]!]);
    for (const [end, n] of [
      [a, way.clone().negate()],
      [b, way],
    ] as const) {
      const centre = this.vertex(end.toArray(), n.toArray(), offsetU, offsetV, tone);
      const rim = Array.from({ length: sides + 1 }, (_, i) => {
        const angle = (i / sides) * Math.PI * 2;
        const at = end
          .clone()
          .addScaledVector(p, Math.cos(angle) * radius)
          .addScaledVector(q, Math.sin(angle) * radius);
        return this.vertex(at.toArray(), n.toArray(), offsetU, offsetV, tone);
      });
      for (let i = 0; i < sides; i++) this.triangle(centre, rim[i]!, rim[i + 1]!);
    }
    return this;
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    geometry.setAttribute('tone', new BufferAttribute(new Float32Array(this.tone), 1));
    geometry.setIndex(this.index);
    return geometry;
  }

  /** Where the next piece is cut from, and how much darker or lighter it is than the rest. */
  private cut(): Triple {
    const n = ++this.pieces;
    const fraction = (step: number) => (n * step) % 1;
    return [
      fraction(0.6180339887) * 100,
      fraction(0.7548776662) * 100,
      0.9 + 0.2 * fraction(0.5698402911),
    ];
  }

  private vertex(p: Triple, n: Triple, u: number, v: number, tone: number): number {
    const { at, frame } = this;
    at.set(...p).applyMatrix4(frame);
    this.position.push(at.x, at.y, at.z);
    at.set(...n).transformDirection(frame);
    this.normal.push(at.x, at.y, at.z);
    this.uv.push(u / 100, v / 100);
    this.tone.push(tone);
    return this.tone.length - 1;
  }

  /** Adds a quad wound to agree with its normals. */
  private facing([a, b, c, d]: [number, number, number, number]): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  private triangle(a: number, b: number, c: number): void {
    const read = (from: number[], i: number) => new Vector3().fromArray(from, i * 3);
    const [p, q, r] = [read(this.position, a), read(this.position, b), read(this.position, c)];
    const face = q.sub(p).cross(r.sub(p));
    const normal = read(this.normal, a).add(read(this.normal, b)).add(read(this.normal, c));
    if (face.dot(normal) < 0) this.index.push(a, c, b);
    else this.index.push(a, b, c);
  }
}

const others = (axis: Axis): [Axis, Axis] =>
  [((axis + 1) % 3) as Axis, ((axis + 2) % 3) as Axis].sort() as [Axis, Axis];

/** Normal at one end of a segment, shared with the next segment unless the edge between them is sharp. */
function profileNormal(profile: Profile, segment: number, end: number): [number, number] {
  const of = (i: number): [number, number] => {
    const [p, q] = [profile[i]!, profile[i + 1]!];
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    return [(q[1] - p[1]) / length, -(q[0] - p[0]) / length];
  };
  const own = of(segment);
  const corner = segment + end;
  const neighbour = end ? segment + 1 : segment - 1;
  if (neighbour < 0 || neighbour >= profile.length - 1 || profile[corner]![2]) return own;
  const other = of(neighbour);
  const sum: [number, number] = [own[0] + other[0], own[1] + other[1]];
  const length = Math.hypot(...sum);
  return [sum[0] / length, sum[1] / length];
}

/** An arc from one point to another as profile points, without its first; `bow` > 0 swells outward. */
function curve(from: [number, number], to: [number, number], bow: number, steps = 6): Profile {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  return Array.from({ length: steps }, (_, i) => {
    const t = (i + 1) / steps;
    const swell = 4 * t * (1 - t) * bow;
    return [from[0] + dx * t + dy * swell, from[1] + dy * t - dx * swell, t === 1];
  });
}

/** Cornice: a bead, a deep cove, a fillet and an ogee under the top edge. */
const CORNICE_PROFILE: Profile = [
  [0, 0, true],
  ...curve([0, 0], [0, 0.9], 0.5, 5),
  [0.35, 0.9, true],
  [0.35, 1.3, true],
  ...curve([0.35, 1.3], [2.9, 4.6], -0.2, 8),
  [3.3, 4.6, true],
  [3.3, 5.1, true],
  ...curve([3.3, 5.1], [4.1, 6.1], -0.18, 4),
  ...curve([4.1, 6.1], [4.8, 7.1], 0.18, 4),
  [CORNICE_REACH, 7.1, true],
  [CORNICE_REACH, CORNICE, true],
  [-1, CORNICE, true],
];

/** Base moulding planted on the plinth. */
const BASE_PROFILE: Profile = [
  [1.1, 0, true],
  [1.1, 5.2, true],
  ...curve([1.1, 5.2], [0.35, 6.6], 0.2, 5),
  ...curve([0.35, 6.6], [0, 7.4], -0.2, 4),
];

const BEAD_PROFILE: Profile = [[0, 0, true], ...curve([0, 0], [0, 0.8], 0.55, 5)];

/** Frame moulding for panels, highest at its outer edge. */
export const PANEL_PROFILE: Profile = [
  [0, 0, true],
  [0, 1.1, true],
  ...curve([0, 1.1], [1, 1.3], 0.25, 4),
  ...curve([1, 1.3], [2.1, 0.45], -0.22, 5),
  [2.6, 0.45, true],
  [2.6, 0, true],
];

/** The carcase shared by every bookcase: sides, shelves housed into them, and a boarded back. */
export function carcaseGeometry(spec: BookcaseSpec): BufferGeometry {
  const { width, floors, carcase, depth } = measure(spec);
  const half = width / 2;
  const inner = spec.shelfWidth / 2;
  const j = new Joiner();
  for (const side of [-1, 1]) {
    const [from, to] = side < 0 ? [-half, -inner] : [inner, half];
    j.board([from, 0, BACK.from], [to, carcase, depth], 1, 0.22);
  }
  // Shelves stop a little short of the sides' front edge, and end in the wood of the sides.
  for (const floor of [...floors, carcase]) {
    j.board(
      [-inner - 0.4, floor - spec.board, BACK.to - 0.1],
      [inner + 0.4, floor, depth - 0.25],
      0,
      0.28,
    );
  }
  const boards = Math.max(3, Math.round(spec.shelfWidth / 13));
  for (let i = 0; i < boards; i++) {
    const at = (k: number) => -inner - 0.3 + ((spec.shelfWidth + 0.6) * k) / boards;
    j.board([at(i), spec.plinth - spec.board, BACK.from], [at(i + 1), carcase, BACK.to], 1, 0.3);
  }
  // Plinth and frieze close the front below the first shelf and above the last.
  j.board(
    [-inner - 0.1, 0, depth - 2.6],
    [inner + 0.1, spec.plinth - spec.board + 0.1, depth - 0.7],
    0,
    0.05,
  );
  j.board([-half, carcase + 0.02, depth - 2.4], [half, carcase + FRIEZE, depth - 0.1], 0, 0.1);
  j.board([-half, carcase + 0.02, BACK.from], [half, carcase + FRIEZE, BACK.from + 1.6], 0, 0.1);
  return j.build();
}

/** Bookcases standing side by side, which share a cornice and a base. */
export interface Run {
  /** Indices into `LibraryArrangement.bookcases`, from the left as seen from in front. */
  cases: number[];
  /** Frame of the run: the origin on the floor at the middle of its back, +z out into the room. */
  x: number;
  z: number;
  rotation: number;
  width: number;
}

/** Cornice, base moulding, framed ends and joints of a run of bookcases, in the run's own frame. */
export function trim(j: Joiner, spec: BookcaseSpec, width: number, cases: number): void {
  const { width: single, carcase, depth } = measure(spec);
  const half = width / 2;
  // A bead over the gap between one bookcase and the next.
  for (let i = 1; i < cases; i++) {
    const x = -half + i * (single + 1) - 0.5;
    j.board([x - 0.8, 0, depth - 0.6], [x + 0.8, carcase + FRIEZE, depth + 0.35], 1, 0.3);
  }
  const end = 1.1;
  // The ends: stiles and rails planted on the outermost sides.
  for (const side of [-1, 1]) {
    const [from, to] = side < 0 ? [-half - end, -half] : [half, half + end];
    const stile = 4.6;
    const board = (low: number, high: number, z0: number, z1: number, grain: Axis) =>
      j.board([from, low, z0], [to, high, z1], grain, 0.16);
    board(0, carcase + FRIEZE, BACK.from, BACK.from + stile, 1);
    board(0, carcase + FRIEZE, depth - stile, depth, 1);
    const rails = [
      [0, 13],
      [carcase * 0.46, carcase * 0.46 + 7],
      [carcase - 3, carcase + FRIEZE],
    ] as const;
    for (const [low, high] of rails) board(low, high, BACK.from + stile, depth - stile, 2);
  }
  // Clockwise seen from above, so that the mouldings stand outward.
  const around = (out: number): [number, number][] => [
    [-half - end - out, BACK.from],
    [-half - end - out, depth + out],
    [half + end + out, depth + out],
    [half + end + out, BACK.from],
  ];
  j.moulding(CORNICE_PROFILE, around(0), carcase + FRIEZE - 0.4);
  j.moulding(BEAD_PROFILE, around(0), carcase + 0.4);
  j.moulding(BASE_PROFILE, around(0), 0);
  j.board(
    [-half - end, carcase + FRIEZE + CORNICE - 1.4, BACK.from],
    [half + end, carcase + FRIEZE + CORNICE - 0.45, depth],
    0,
    0.05,
  );
}

/** A brass frame for a card, its back at z = 0; as large as the frieze allows, to be read across a room. */
export const LABEL = { width: 21, height: 5, card: { width: 20, height: 4.1 } } as const;

export function labelHolder(): BufferGeometry {
  const j = new Joiner();
  const { width: w, height: h, card } = LABEL;
  const [x, y] = [w / 2, h / 2];
  const [u, v] = [card.width / 2, card.height / 2];
  j.board([-x, v, 0], [x, y, 0.28], 0, 0.1);
  j.board([-x, -y, 0], [x, -v, 0.28], 0, 0.1);
  j.board([-x, -v, 0], [-u, v, 0.28], 1, 0.1);
  j.board([u, -v, 0], [x, v, 0.28], 1, 0.1);
  for (const side of [-1, 1]) {
    // Ears with a screw through each.
    j.board(
      [side < 0 ? -x - 1.1 : x - 0.1, -0.55, 0],
      [side < 0 ? -x + 0.1 : x + 1.1, 0.55, 0.2],
      0,
      0.09,
    );
    j.rod([side * (x + 0.55), 0, 0.1], [side * (x + 0.55), 0, 0.3], 0.26, 12);
  }
  return j.build();
}

/** The book that `standGeometry` is made for. */
export const STAND = { width: 15, height: 22, thickness: 3 } as const;

/**
 * A wire easel for a book shown face out, in the frame of the reclined book: its foot at y = 0, its back
 * cover at z = 0.
 */
export function standGeometry(recline = 0.21): BufferGeometry {
  const j = new Joiner();
  const r = 0.16;
  const back = -r - 0.04;
  const front = STAND.thickness + r + 0.04;
  // The shelf falls away from the foot of the reclined frame toward the back.
  const heel = 7;
  const rear: Triple[] = [-1, 1].map((side) => [
    side * 3.6,
    -r + heel * Math.sin(recline),
    back - heel * Math.cos(recline),
  ]);
  for (const [i, side] of [-1, 1].entries()) {
    const x = side * 3.6;
    j.rod([x, -r, back], [x, 14.5, back], r, 8);
    j.rod([x, -r, back], [x, -r, front], r, 8);
    j.rod([x, -r, front], [x, 1.5, front + 0.1], r, 8);
    j.rod([x, 13.2, back], rear[i]!, r, 8);
    j.rod([x, -r, back], rear[i]!, r, 8);
  }
  j.rod([-3.6, 10.5, back], [3.6, 10.5, back], r, 8);
  j.rod(rear[0]!, rear[1]!, r, 8);
  return j.build();
}

export interface Ladder {
  wood: BufferGeometry;
  brass: BufferGeometry;
}

/** A library ladder standing against the rail; the origin is on the floor below the rail. */
export function ladderGeometry(railHeight: number): Ladder {
  const wood = new Joiner();
  const brass = new Joiner();
  const reach = 46;
  const height = railHeight + 9;
  const lean = Math.atan2(reach - 3, railHeight);
  const length = height / Math.cos(lean);
  wood.frame.makeRotationX(-lean).setPosition(0, 0, reach);
  brass.frame.copy(wood.frame);
  const half = 21;
  for (const side of [-1, 1]) {
    const x = side * half;
    wood.board([x - 1.2, 4, -3.4], [x + 1.2, length, 3.4], 1, 0.35);
    // Wheels run on the floor, and hooks on the rail.
    brass.rod([x - 0.7, 3.4, 0], [x + 0.7, 3.4, 0], 3.3, 24);
    const rail = railHeight / Math.cos(lean);
    brass.rod([x, rail, -3.2], [x, rail, -6.2], 0.45, 10);
    brass.rod([x, rail - 2, -3.5], [x, rail + 3, -3.5], 0.9, 10);
  }
  const treads = Math.floor((length - 24) / 27);
  for (let i = 0; i < treads; i++) {
    const y = 25 + i * 27;
    wood.board([-half + 1, y, -4.6], [half - 1, y + 2, 4.6], 0, 0.3);
  }
  return { wood: wood.build(), brass: brass.build() };
}
