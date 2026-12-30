import { BufferAttribute, BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Radius, height, and how far the corner there is rounded; by default just enough to catch the light. */
export type Turn = [radius: number, height: number, round?: number];

interface Station {
  r: number;
  y: number;
  /** Outward. */
  nr: number;
  ny: number;
  /** 1 in a crevice. */
  deep: number;
}

/** Dirt and shade reach this far out of a crevice, cm. */
const REACH = 0.3;

/**
 * What a lathe makes of an outline that is given from below, or from the outside in: straight runs between rounded
 * corners. Apart from `position` and `normal` it has `wear`: how deep in a crevice a point lies, 0 to 1, and its
 * distance from the axis, along which the tool has left its marks.
 */
export function turned(outline: Turn[], segments = 64): BufferGeometry {
  const stations = follow(outline);
  const [position, normal, wear]: number[][] = [[], [], []];
  const index: number[] = [];
  const row = segments + 1;
  stations.forEach(({ r, y, nr, ny, deep }, i) => {
    for (let k = 0; k <= segments; k++) {
      const angle = (k / segments) * 2 * Math.PI;
      const [s, c] = [Math.sin(angle), Math.cos(angle)];
      position!.push(r * s, y, r * c);
      normal!.push(nr * s, ny, nr * c);
      wear!.push(deep, r);
      if (i === 0 || k === segments) continue;
      const at = i * row + k;
      index.push(at - row, at - row + 1, at, at, at - row + 1, at + 1);
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position!), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal!), 3));
  geometry.setAttribute('wear', new BufferAttribute(new Float32Array(wear!), 2));
  geometry.setIndex(index);
  return geometry;
}

/** Points along an outline, with exact normals. */
export function follow(outline: Turn[]): Station[] {
  const stations: Station[] = [];
  const last = outline.length - 1;
  const way = (i: number) => {
    const [a, b] = [outline[i]!, outline[i + 1]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { r: (b[0] - a[0]) / length, y: (b[1] - a[1]) / length, length };
  };
  for (let i = 0; i <= last; i++) {
    const [r, y, round = 0.05] = outline[i]!;
    const [into, out] = [way(Math.max(0, i - 1)), way(Math.min(last - 1, i))];
    const cross = into.r * out.y - into.y * out.r;
    const angle = Math.atan2(cross, into.r * out.r + into.y * out.y);
    const put = (at: { r: number; y: number }, dir: { r: number; y: number }, deep: number) =>
      stations.push({ ...at, nr: dir.y, ny: -dir.r, deep });
    if (i === 0 || i === last || Math.abs(angle) < 0.02) {
      put({ r, y }, out, 0);
      continue;
    }
    const half = Math.tan(Math.abs(angle) / 2);
    const cut = Math.min(round * half, into.length * 0.48, out.length * 0.48);
    const radius = cut / half;
    // A corner that turns to the right, going up the outside, is an inner one.
    const deep = angle < -0.35 ? Math.min(1, -angle / 1.2) * Math.min(1, 0.35 / radius) : 0;
    const start = { r: r - into.r * cut, y: y - into.y * cut };
    if (deep > 0 && into.length > REACH + 2 * cut)
      put({ r: start.r - into.r * REACH, y: start.y - into.y * REACH }, into, 0);
    const steps = Math.max(2, Math.ceil(Math.abs(angle) / 0.26));
    const side = Math.sign(angle);
    // Middle of the arc: beside its start.
    const middle = { r: start.r - side * into.y * radius, y: start.y + side * into.r * radius };
    for (let k = 0; k <= steps; k++) {
      const turn = (angle * k) / steps;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const dir = { r: into.r * c - into.y * s, y: into.r * s + into.y * c };
      put({ r: middle.r + side * dir.y * radius, y: middle.y - side * dir.r * radius }, dir, deep);
    }
    const end = { r: r + out.r * cut, y: y + out.y * cut };
    if (deep > 0 && out.length > REACH + 2 * cut)
      put({ r: end.r + out.r * REACH, y: end.y + out.y * REACH }, out, 0);
  }
  return stations;
}

/** Gives a geometry of three's the attributes of a turned one. */
export function worn(geometry: BufferGeometry, deep = 0): BufferGeometry {
  const { count } = geometry.getAttribute('position');
  const wear = new Float32Array(2 * count);
  for (let i = 0; i < count; i++) wear[2 * i] = deep;
  geometry.deleteAttribute('uv');
  geometry.setAttribute('wear', new BufferAttribute(wear, 2));
  return geometry;
}

export function merge(...parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}
