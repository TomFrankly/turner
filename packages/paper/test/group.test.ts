import { describe, expect, it } from 'vitest';
import { PaperSheet, SheetGroup, SheetSurface } from '../src/index.ts';
import { bookAt } from './book-profiles.ts';
import { FRAME, HEIGHT, WIDTH } from './gestures.ts';

const fine = [21, 29] as const;
const coarse = [13, 17] as const;

/**
 * Deepest crossing of successive leaves, as rendered: how far points of the first lie on the verso
 * side of the second, where the two face each other.
 */
function crossing(first: PaperSheet, second: PaperSheet): number {
  const surface = new SheetSurface(second.columns, second.rows, 2);
  surface.update(second.positions);
  let deepest = 0;
  const { positions: p, normals: n, columns } = first;
  const { positions: q, normals: m } = surface;
  for (let i = 0; i < p.length; i += 3) {
    if ((i / 3) % columns < 2) continue;
    let closest = 0;
    let best = Infinity;
    for (let k = 0; k < q.length; k += 3) {
      const d = (p[i]! - q[k]!) ** 2 + (p[i + 1]! - q[k + 1]!) ** 2 + (p[i + 2]! - q[k + 2]!) ** 2;
      if (d < best) {
        best = d;
        closest = k;
      }
    }
    const k = closest;
    // Only facing parts of the two pages can be compared.
    if (n[i]! * m[k]! + n[i + 1]! * m[k + 1]! + n[i + 2]! * m[k + 2]! < 0.7 || best > 1) continue;
    const signed =
      (p[i]! - q[k]!) * m[k]! +
      (p[i + 1]! - q[k + 1]!) * m[k + 1]! +
      (p[i + 2]! - q[k + 2]!) * m[k + 2]!;
    deepest = Math.max(deepest, -signed);
  }
  return deepest;
}

describe('SheetGroup', () => {
  it.each([
    ['fine sheets', [fine, fine, fine, fine], 0.05],
    ['coarse sheets', [coarse, coarse, coarse, coarse, coarse, coarse], 0.15],
    ['a mixture', [fine, coarse, fine, coarse, coarse], 0.3],
  ])(
    'riffles %s there and back without crossing',
    (_, grids, tolerance) => {
      const { support, spine } = bookAt(94);
      const sheets = grids.map(
        ([columns, rows]) =>
          new PaperSheet({ width: WIDTH, height: HEIGHT, columns, rows, support, spine }),
      );
      const group = new SheetGroup(sheets);
      let deepest = 0;
      for (const side of ['left', 'right'] as const) {
        const order = side === 'left' ? sheets : [...sheets].reverse();
        for (let frame = 0; frame < order.length * 7 || (!group.atRest && frame < 300); frame++) {
          if (frame % 7 === 0) order[frame / 7]?.turnTo(side);
          group.step(FRAME);
          if (frame % 3 !== 0) continue;
          for (let i = 0; i + 1 < sheets.length; i++) {
            deepest = Math.max(deepest, crossing(sheets[i]!, sheets[i + 1]!));
          }
        }
        expect(group.atRest).toBe(true);
        expect(sheets.map((sheet) => sheet.side)).toEqual(sheets.map(() => side));
      }
      expect(deepest).toBeLessThan(tolerance);
    },
    20_000,
  );

  it('keeps a page in the hand above the one that is turned beneath it', () => {
    const { support, spine } = bookAt(94);
    const sheets = [0, 1].map(
      () => new PaperSheet({ width: WIDTH, height: HEIGHT, support, spine }),
    );
    const group = new SheetGroup(sheets);
    sheets[0]!.grab(0.95, 0.5);
    for (let frame = 0; frame < 120; frame++) {
      sheets[0]!.dragTo(9, 6, 0);
      if (frame === 30) sheets[1]!.turnTo('left');
      // The hand beneath waits for the page in front, as `leash` is meant for.
      sheets[1]!.leash = sheets[0]!.progress;
      group.step(FRAME);
      if (frame > 30 && frame % 3 === 0)
        expect(crossing(sheets[0]!, sheets[1]!)).toBeLessThan(0.35);
    }
  });
});
