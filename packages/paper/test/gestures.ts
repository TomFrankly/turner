import type { PaperSheet, SupportSurface } from '../src/index.ts';

export const WIDTH = 14;
export const HEIGHT = 21;
export const FRAME = 1 / 60;

/** Stacks of unequal height that dip towards the gutter, as in an open book. */
export const openBook: SupportSurface = {
  heightAt(x, z) {
    if (Math.abs(x) > WIDTH || Math.abs(z) > HEIGHT / 2) return 0;
    const top = x < 0 ? 0.9 : 1.5;
    return top - (top - 0.8) * Math.exp(-((x / 0.9) ** 2));
  },
};
export const SPINE = { x: 0, y: 0.8 };

export interface Gesture {
  /** Called before every frame; `t` is in seconds. */
  drive(sheet: PaperSheet, t: number): void;
  /** When the hand has let go. */
  end: number;
  lands: 'left' | 'right';
}

const once = (t: number, at: number) => t >= at - 1e-9 && t < at + FRAME - 1e-9;

function drag(
  u: number,
  v: number,
  end: number,
  path: (k: number, sheet: PaperSheet) => [number, number, number],
  lands: 'left' | 'right',
): Gesture {
  return {
    end,
    lands,
    drive(sheet, t) {
      if (once(t, 0)) sheet.grab(u, v);
      if (t < end - 1e-9) sheet.dragTo(...path(t / end, sheet));
      else if (once(t, end)) sheet.release();
    },
  };
}

const across = (from: number, to: number, z: number) => (k: number, sheet: PaperSheet) => {
  const x = from + (to - from) * k;
  return [x, sheet.comfortableHeight(x, z), z] as [number, number, number];
};

export const gestures: Record<string, Gesture> = {
  'slow drag from the fore-edge': drag(0.98, 0.5, 2, across(13.5, -13.5, 0), 'left'),
  'corner drag': drag(
    0.97,
    0.96,
    2,
    (k, sheet) => across(13.5, -13.5, 9.7 - 4 * Math.sin(Math.PI * k))(k, sheet),
    'left',
  ),
  'corner peeled back over the page': drag(
    0.97,
    0.96,
    1.5,
    (k) => [13.5 - 8 * k, 1.5 + 5 * k, 9.7 - 6 * k],
    'right',
  ),
  'violent flick': drag(0.98, 0.6, 0.1, across(13.5, -2, 2), 'left'),
  'impossible places': drag(
    0.98,
    0.9,
    2.4,
    (k) => (k < 1 / 3 ? [-40, 30, 60] : k < 2 / 3 ? [2, -20, -40] : [6, 2, 0]),
    'right',
  ),
  'released early': drag(0.98, 0.5, 0.8, across(13.5, 5, 0), 'right'),
  'released late': drag(0.98, 0.5, 0.8, across(13.5, -5, 0), 'left'),
  'programmatic turn': {
    end: 0.65,
    lands: 'left',
    drive: (sheet, t) => {
      if (once(t, 0)) sheet.turnTo('left');
    },
  },
};

export interface Shape {
  /** Largest relative lengthening and shortening of any grid edge. */
  stretch: number;
  compression: number;
  /** Root mean square strain over all edges. */
  strain: number;
  /** Largest departure of a cell's corner from a right angle, radians. */
  shear: number;
  /** Total absolute angle deficit over the interior, steradians: 0 for a developable surface. */
  gauss: number;
  /** Deepest point below the support, cm. */
  penetration: number;
  /** Farthest point above the support, cm. */
  clearance: number;
  /** Sharpest bend between neighbouring edges on a grid line, radians. */
  crease: number;
}

export function measure(sheet: PaperSheet, support: SupportSurface): Shape {
  const { columns, rows, positions: p } = sheet;
  const dx = sheet.width / (columns - 1);
  const dz = sheet.height / (rows - 1);
  const shape = {
    stretch: 0,
    compression: 0,
    strain: 0,
    shear: 0,
    gauss: 0,
    penetration: 0,
    clearance: 0,
    crease: 0,
  };
  const edge = (i: number, j: number) =>
    [0, 1, 2].map((a) => p[j * 3 + a]! - p[i * 3 + a]!) as [number, number, number];
  const length = (e: readonly number[]) => Math.hypot(e[0]!, e[1]!, e[2]!);
  const angle = (a: readonly number[], b: readonly number[]) =>
    Math.acos(
      Math.min(
        1,
        Math.max(-1, (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) / length(a) / length(b)),
      ),
    );
  let squares = 0;
  let edges = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const i = r * columns + c;
      const right = c < columns - 1 ? edge(i, i + 1) : undefined;
      const down = r < rows - 1 ? edge(i, i + columns) : undefined;
      const left = c > 0 ? edge(i, i - 1) : undefined;
      const up = r > 0 ? edge(i, i - columns) : undefined;
      for (const [e, rest] of [
        [right, dx],
        [down, dz],
      ] as const) {
        if (!e) continue;
        const strain = length(e) / rest - 1;
        squares += strain * strain;
        edges++;
        shape.stretch = Math.max(shape.stretch, strain);
        shape.compression = Math.max(shape.compression, -strain);
      }
      if (right && down)
        shape.shear = Math.max(shape.shear, Math.abs(angle(right, down) - Math.PI / 2));
      if (left && right) shape.crease = Math.max(shape.crease, Math.PI - angle(left, right));
      if (up && down) shape.crease = Math.max(shape.crease, Math.PI - angle(up, down));
      if (left && right && up && down) {
        const total = angle(right, down) + angle(down, left) + angle(left, up) + angle(up, right);
        shape.gauss += Math.abs(2 * Math.PI - total);
      }
      if (c === 0) continue;
      const gap = p[i * 3 + 1]! - support.heightAt(p[i * 3]! * 0.995, p[i * 3 + 2]! * 0.995);
      shape.penetration = Math.max(shape.penetration, -gap);
      shape.clearance = Math.max(shape.clearance, gap);
    }
  }
  shape.strain = Math.sqrt(squares / edges);
  return shape;
}
