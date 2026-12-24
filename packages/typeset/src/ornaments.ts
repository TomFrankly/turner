/**
 * Printer's ornaments, drawn from tapered strokes and leaves. Each is an SVG path centred on the
 * origin, y down, in units where the design is about 100 wide. They are filled, never stroked, so
 * that they scale like type.
 */
export interface Ornament {
  d: string;
  /** Extent about the origin, in design units. */
  width: number;
  height: number;
}

type Point = readonly [x: number, y: number];

const n = (v: number): string => String(Math.round(v * 100) / 100);

/** A closed curve through the points (Catmull–Rom, converted to cubic Béziers). */
function smooth(points: Point[], corners: ReadonlySet<number> = new Set()): string {
  const count = points.length;
  const at = (i: number): Point => points[(i + count) % count]!;
  let d = `M${n(points[0]![0])} ${n(points[0]![1])}`;
  for (let i = 0; i < count; i++) {
    const p0 = corners.has(i) ? at(i) : at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = corners.has((i + 1) % count) ? p2 : at(i + 2);
    const c = [
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1],
    ];
    d += `C${c.map(n).join(' ')}`;
  }
  return `${d}Z`;
}

/** A stroke along `path` (t in 0..1) whose half-width is `half(t)`. */
function stroke(path: (t: number) => Point, half: (t: number) => number, samples = 14): string {
  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const [x, y] = path(t);
    const [ax, ay] = path(Math.max(0, t - 1e-3));
    const [bx, by] = path(Math.min(1, t + 1e-3));
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (-(by - ay) / length) * half(t);
    const ny = ((bx - ax) / length) * half(t);
    left.push([x + nx, y + ny]);
    right.push([x - nx, y - ny]);
  }
  return smooth([...left, ...right.reverse()], new Set([0, samples, samples + 1, 2 * samples + 1]));
}

function bezier(a: Point, b: Point, c: Point, d: Point): (t: number) => Point {
  return (t) => {
    const s = 1 - t;
    const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t] as const;
    return [
      w[0] * a[0] + w[1] * b[0] + w[2] * c[0] + w[3] * d[0],
      w[0] * a[1] + w[1] * b[1] + w[2] * c[1] + w[3] * d[1],
    ];
  };
}

/** A pointed leaf growing from `base` at `angle` (radians, y down), its tip curling by `curl`. */
function leaf(base: Point, angle: number, length: number, width: number, curl = 0.25): string {
  const [x, y] = base;
  const tip: Point = [x + length * Math.cos(angle), y + length * Math.sin(angle)];
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  const mid = (t: number, k: number): Point => [
    x + (tip[0] - x) * t + nx * k,
    y + (tip[1] - y) * t + ny * k,
  ];
  const bow = curl * length;
  const a1 = mid(0.3, bow * 0.7 + width);
  const a2 = mid(0.75, bow * 0.8 + width * 0.6);
  const b1 = mid(0.75, bow * 0.8 - width * 0.35);
  const b2 = mid(0.3, bow * 0.7 - width);
  return (
    `M${n(x)} ${n(y)}C${[...a1, ...a2, ...tip].map(n).join(' ')}` +
    `C${[...b1, ...b2, x, y].map(n).join(' ')}Z`
  );
}

/** Runs the same way round as strokes and leaves, so that overlaps fill rather than cancel. */
function disc(x: number, y: number, r: number): string {
  const k = 0.5523 * r;
  return (
    `M${n(x + r)} ${n(y)}C${[x + r, y - k, x + k, y - r, x, y - r].map(n).join(' ')}` +
    `C${[x - k, y - r, x - r, y - k, x - r, y].map(n).join(' ')}` +
    `C${[x - r, y + k, x - k, y + r, x, y + r].map(n).join(' ')}` +
    `C${[x + k, y + r, x + r, y + k, x + r, y].map(n).join(' ')}Z`
  );
}

function lozenge(x: number, y: number, rx: number, ry: number): string {
  // Sides bowed inwards, as cut by hand.
  const q = (px: number, py: number): string => `${n(px)} ${n(py)}`;
  const k = 0.32;
  return (
    `M${q(x, y - ry)}Q${q(x + rx * k, y - ry * k)} ${q(x + rx, y)}` +
    `Q${q(x + rx * k, y + ry * k)} ${q(x, y + ry)}Q${q(x - rx * k, y + ry * k)} ${q(x - rx, y)}` +
    `Q${q(x - rx * k, y - ry * k)} ${q(x, y - ry)}Z`
  );
}

/** Reflects a path made of M, L, C, Q and Z commands with absolute coordinates in the y axis. */
function mirror(d: string): string {
  let x = true;
  return d.replace(/[A-Z]|-?[\d.]+/g, (token) => {
    if (/[A-Z]/.test(token)) return ((x = true), token);
    const out = x && token !== '0' ? (token.startsWith('-') ? token.slice(1) : `-${token}`) : token;
    x = !x;
    return out;
  });
}

const both = (paths: string[]): string => paths.join('') + paths.map(mirror).join('');

const taper =
  (peak: number, power = 0.8) =>
  (t: number): number =>
    peak * Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.94)) ** power;

/** Two sprays of leaf and scroll about a flower; for the title page. */
export const spray: Ornament = (() => {
  // The stem ends level, at the top of the scroll that carries it on.
  const stem = bezier([10.4, 5.6], [18, 13], [27, -2.1], [40, -1]);
  const centre: Point = [40, 6];
  const scroll = (t: number): Point => {
    const angle = Math.PI * (2.75 * t - 0.5);
    const r = 7 * (1 - t) ** 0.85 + 1.2 * t;
    return [centre[0] + r * Math.cos(angle), centre[1] + r * Math.sin(angle)];
  };
  const upper = bezier(stem(0.22), [20, -4], [25, -13], [33, -9.4]);
  const lower = bezier(stem(0.5), [28, 9], [24, 14.5], [17.5, 12.4]);
  const half = [
    stroke(stem, (t) => 0.3 + 0.45 * Math.min(1, 5 * t)),
    stroke(scroll, (t) => 0.75 - 0.3 * t, 26),
    disc(...scroll(0.97), 1.5),
    stroke(upper, (t) => 0.65 - 0.3 * t),
    disc(33.6, -8.9, 1.25),
    stroke(lower, (t) => 0.65 - 0.3 * t),
    disc(17, 12, 1.25),
    leaf(upper(0.3), -1.95, 8.5, 2, 0.18),
    leaf(upper(0.45), 0.05, 8.5, 1.9, -0.18),
    leaf(upper(0.72), -1.35, 7.5, 1.8, 0.2),
    leaf(lower(0.35), 0.5, 8, 1.9, -0.2),
    leaf(lower(0.7), 1.65, 7, 1.7, -0.2),
    leaf(stem(0.72), -1.05, 8.5, 2, 0.2),
    leaf(stem(0.95), -0.75, 8.5, 1.9, 0.22),
    leaf(scroll(0.16), -0.35, 7, 1.7, 0.2),
  ];
  const petals: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 - Math.PI / 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const at = (u: number, v: number): Point => [u * c - v * s, u * s + v * c];
    petals.push(
      smooth(
        [
          at(2.1, 0),
          at(4.6, 2),
          at(7.6, 1.9),
          at(8.6, 0.8),
          at(8.1, 0),
          at(8.6, -0.8),
          at(7.6, -1.9),
          at(4.6, -2),
        ],
        new Set([0, 4]),
      ),
    );
    const b = a + Math.PI / 6;
    petals.push(leaf([4.7 * Math.cos(b), 4.7 * Math.sin(b)], b, 4.6, 0.7, 0));
  }
  return { d: both(half) + petals.join('') + disc(0, 0, 1.5), width: 100, height: 34 };
})();

/** A lozenge between two swelled rules; under chapter numerals. */
export const swelledRule: Ornament = {
  d:
    both([
      stroke(
        (t) => [6 + 38 * t, 0],
        (t) => 0.22 + 0.75 * Math.sin(Math.PI * t) ** 1.6,
        10,
      ),
      lozenge(4.6, 0, 1.4, 1.4),
    ]) + lozenge(0, 0, 2.6, 4),
  width: 88,
  height: 8,
};

/** A small paired leaf; for part titles, contents and the colophon. */
export const leafPair: Ornament = {
  d:
    both([
      leaf([3.6, 0.2], -0.42, 16, 2.9, 0.2),
      leaf([3.6, 0.6], 0.5, 11, 2.2, -0.2),
      stroke(bezier([4, 0.6], [11, 3.4], [19, 3.4], [27, -1.4]), taper(0.6)),
      disc(28.2, -2.3, 1.35),
    ]) + lozenge(0, 0, 2.5, 3.8),
  width: 60,
  height: 16,
};

const box = (x: number, y: number, size: number): string => `M${x} ${y}h${size}v${size}h${-size}Z`;
/** The same outline the other way round, which cuts a hole when filled. */
const hole = (x: number, y: number, size: number): string => `M${x} ${y}v${size}h${size}v${-size}Z`;

/** Boxes to tick, 100 units square, with the lower left corner at the origin. */
export const openBox: Ornament = {
  d: box(0, -100, 100) + hole(7, -93, 86),
  width: 100,
  height: 100,
};
export const tickedBox: Ornament = {
  d:
    openBox.d +
    stroke(bezier([18, -58], [28, -48], [38, -34], [44, -20]), (t) => 3 + 5 * t) +
    stroke(bezier([43, -18], [58, -58], [84, -92], [116, -116]), (t) => 8 - 6.5 * t),
  width: 100,
  height: 100,
};

/** Three lozenges; marks a break between scenes. */
export const asterism: Ornament = {
  d: lozenge(-16, 0, 2.6, 2.6) + lozenge(0, 0, 2.6, 2.6) + lozenge(16, 0, 2.6, 2.6),
  width: 38,
  height: 6,
};
