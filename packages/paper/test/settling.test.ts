import { describe, expect, it } from 'vitest';
import { PaperSheet } from '../src/index.ts';
import { bookAt, leavesTurned } from './book-profiles.ts';
import { FRAME, HEIGHT, WIDTH, measure } from './gestures.ts';

const grids = [
  { columns: 21, rows: 29 },
  { columns: 13, rows: 17 },
];

describe.each(grids)('on real gutters, grid $columns × $rows', (grid) => {
  it.each(
    leavesTurned.flatMap((turned) => [[turned, 'left'] as const, [turned, 'right'] as const]),
  )('with %i leaves turned, a page turned to the %s lies flat within 1.4 s', (turned, side) => {
    const { support, spine } = bookAt(turned);
    const start = side === 'left' ? 'right' : 'left';
    const sheet = new PaperSheet({
      width: WIDTH,
      height: HEIGHT,
      support,
      spine,
      side: start,
      ...grid,
    });
    sheet.turnTo(side);
    let time = 0;
    while (!sheet.atRest && time < 3) {
      sheet.step(FRAME);
      time += FRAME;
    }
    expect(time).toBeLessThan(1.4);
    expect(sheet.side).toBe(side);
    const { solver } = sheet;
    for (let i = 0; i < solver.count; i++) {
      if (i % grid.columns === 0) continue;
      const gap = solver.y[i]! - solver.ground(solver.x[i]!, solver.z[i]!);
      expect(gap).toBeGreaterThan(-0.005);
      expect(gap).toBeLessThan(0.05);
    }
    expect(measure(sheet, support).stretch).toBeLessThan(0.002);
  });
});
