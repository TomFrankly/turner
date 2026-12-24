/**
 * Cost of one 60 Hz frame while a page turns: `npx tsx packages/paper/scripts/bench.ts`.
 * The motion is deterministic, so every frame is timed on several identical runs and the fastest
 * counts, which removes most of the noise of a busy machine.
 */
import { PaperSheet } from '../src/index.ts';
import { bookAt } from '../test/book-profiles.ts';

const RUNS = 25;
const { support, spine } = bookAt(94);

for (const [columns, rows] of [
  [25, 33],
  [19, 25],
  [13, 17],
  [10, 14],
] as const) {
  const best: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const sheet = new PaperSheet({ width: 14, height: 21, columns, rows, support, spine });
    sheet.turnTo('left');
    for (let frame = 0; !sheet.atRest; frame++) {
      const start = performance.now();
      sheet.step(1 / 60);
      best[frame] = Math.min(best[frame] ?? Infinity, performance.now() - start);
    }
  }
  best.sort((a, b) => a - b);
  const at = (q: number) => best[Math.floor(q * (best.length - 1))]!.toFixed(2);
  console.log(`${columns} × ${rows}: median ${at(0.5)} ms, slowest ${at(1)} ms`);
}
