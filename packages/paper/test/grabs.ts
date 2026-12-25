import { PaperSheet, type Side, type SupportSurface } from '../src/index.ts';
import { FRAME, HEIGHT, WIDTH, measure } from './gestures.ts';

/** What a page does while a hand carries it over from one side. Lengths in mm. */
export interface Lift {
  /** Share of the way across, 0..1. */
  carried: number;
  /** Largest departure of the fore-edge from the straight line between its corners. */
  bow: number;
  /** The same for the straightest line down the page through the hand's distance from the spine. */
  bulge: number;
  /** Heights of the corners at head and foot and of the middle of the fore-edge above where they lay. */
  head: number;
  middle: number;
  foot: number;
  /** Height of the held point. */
  held: number;
  /** Total angle deficit, sr, and largest stretch of any grid edge; see `measure`. */
  gauss: number;
  stretch: number;
  /** Largest distance that any point has moved since the frame before. */
  step: number;
}

export interface Grab {
  u: number;
  v: number;
  /** Time in which the hand goes from where it took the page to the same place on the other side, s. */
  duration: number;
  side: Side;
  support: SupportSurface;
  spine: { x: number; y: number };
}

/**
 * Carries a page over by a point (u, v) as a pointer does: along a parabola half as high as it is wide.
 * Returns the state of the page in every frame, and the sheet.
 */
export function carry(grab: Grab, until = 1): { lifts: Lift[]; sheet: PaperSheet } {
  const { u, v, duration, side, support, spine } = grab;
  const sheet = new PaperSheet({ width: WIDTH, height: HEIGHT, support, spine, side });
  const { columns, rows, positions: p } = sheet;
  const at = (c: number, r: number) => 3 * (r * columns + c);
  const column = Math.round(u * (columns - 1));
  const hold = at(column, Math.round(v * (rows - 1)));
  const start = p.slice();
  const direction = side === 'right' ? 1 : -1;
  const reach = Math.abs(p[hold]! - spine.x);
  const lifts: Lift[] = [];
  const bend = (c: number) => {
    const a = at(c, 0);
    const b = at(c, rows - 1);
    const d = [0, 1, 2].map((k) => p[b + k]! - p[a + k]!);
    const length = Math.hypot(...d);
    let most = 0;
    for (let r = 1; r < rows - 1; r++) {
      const e = [0, 1, 2].map((k) => p[at(c, r) + k]! - p[a + k]!);
      const along = (e[0]! * d[0]! + e[1]! * d[1]! + e[2]! * d[2]!) / length;
      most = Math.max(most, Math.sqrt(Math.max(0, Math.hypot(...e) ** 2 - along ** 2)));
    }
    return 10 * most;
  };
  sheet.grab(u, v);
  const before = p.slice();
  for (let time = 0; time < until * duration - 1e-9;) {
    time += FRAME;
    const carried = time / duration;
    const x = 1 - 2 * carried;
    sheet.dragTo(
      spine.x + direction * reach * x,
      start[hold + 1]! + 0.52 * reach * (1 - x * x),
      (v - 0.5) * HEIGHT,
    );
    before.set(p);
    sheet.step(FRAME);
    const { gauss, stretch } = measure(sheet, support);
    let step = 0;
    for (let i = 0; i < p.length; i += 3)
      step = Math.max(
        step,
        Math.hypot(p[i]! - before[i]!, p[i + 1]! - before[i + 1]!, p[i + 2]! - before[i + 2]!),
      );
    const rise = (i: number) => 10 * (p[i + 1]! - start[i + 1]!);
    lifts.push({
      carried,
      bow: bend(columns - 1),
      bulge: bend(column),
      head: rise(at(columns - 1, 0)),
      middle: rise(at(columns - 1, (rows - 1) / 2)),
      foot: rise(at(columns - 1, rows - 1)),
      held: rise(hold),
      gauss,
      stretch,
      step: 10 * step,
    });
  }
  return { lifts, sheet };
}
