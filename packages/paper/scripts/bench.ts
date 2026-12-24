/**
 * Cost of a 60 Hz frame: `npx tsx packages/paper/scripts/bench.ts`.
 * The motion is deterministic, so every frame is timed on several identical runs and the fastest
 * counts, which removes most of the noise of a busy machine.
 */
import { PaperSheet, SheetGroup } from '../src/index.ts';
import { bookAt } from '../test/book-profiles.ts';

const RUNS = 25;
const { support, spine } = bookAt(94);

for (const [count, columns, rows] of [
  [1, 25, 33],
  [1, 21, 29],
  [1, 13, 17],
  [5, 21, 29],
  [6, 13, 17],
  [12, 13, 17],
  [12, 9, 13],
] as const) {
  const best: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const options = { width: 14, height: 21, columns, rows, support, spine };
    const sheets = Array.from({ length: count }, () => new PaperSheet(options));
    const group = new SheetGroup(sheets);
    for (let frame = 0; frame < count * 6 || !group.atRest; frame++) {
      if (frame % 6 === 0) sheets[frame / 6]?.turnTo('left');
      const start = performance.now();
      group.step(1 / 60);
      best[frame] = Math.min(best[frame] ?? Infinity, performance.now() - start);
    }
  }
  best.sort((a, b) => a - b);
  const at = (q: number) => best[Math.floor(q * (best.length - 1))]!.toFixed(2);
  console.log(`${count} × (${columns} × ${rows}): median ${at(0.5)} ms, slowest frame ${at(1)} ms`);
}
