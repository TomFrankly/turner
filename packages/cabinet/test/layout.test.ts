import { describe, expect, it } from 'vitest';
import { heightOf, legible, planCabinets, TRAVEL } from '../src/layout.ts';
import { roomView } from '../src/views.ts';
import { headsOf, standFolders } from '../src/leaning.ts';
import { Runner } from '../src/runner.ts';

const WIDE = { width: 900, height: 520 };
const PHONE = { width: 390, height: 624 };

describe('planCabinets', () => {
  it.each([0, 1, 5, 9, 23, 200])('has a place of its own for each of %i drawers', (count) => {
    for (const viewport of [WIDE, PHONE]) {
      const { slots, blanks, cabinets, rows } = planCabinets(count, viewport);
      expect(slots).toHaveLength(count);
      expect(slots.length + blanks.length).toBe(cabinets * rows);
      expect(new Set([...slots, ...blanks].map(({ x, row }) => `${x}/${row}`)).size).toBe(
        cabinets * rows,
      );
    }
  });

  it('fills a cabinet from the top, and then the next to the right', () => {
    const { slots, rows } = planCabinets(12, WIDE);
    expect(slots[0]!.row).toBe(rows - 1);
    expect(slots[1]!.row).toBe(rows - 2);
    expect(slots[rows]!.x).toBeGreaterThan(slots[0]!.x);
  });

  it('keeps cards legible however many drawers there are', () => {
    const plan = planCabinets(200, WIDE);
    expect(heightOf(plan.rows)).toBeLessThan(legible(WIDE));
    expect(roomView(plan, WIDE).extent).toBeLessThanOrEqual(legible(WIDE) * 1.01);
  });
});

describe('headsOf', () => {
  it.each([1, 3, 9, 40, 160])('never lets %i folders pass through each other', (count) => {
    const stand = standFolders(Array.from({ length: count }, (_, i) => 1 + ((i * 7) % 20)));
    for (const gap of [null, 0, Math.floor(count / 2), count - 1]) {
      const heads = headsOf(stand, gap);
      for (let i = 1; i < count; i++) {
        expect(stand.feet[i]!).toBeGreaterThan(stand.feet[i - 1]!);
        expect(heads[i]!).toBeGreaterThan(heads[i - 1]!);
      }
    }
  });

  it('opens a gap before the folder it is asked to', () => {
    const stand = standFolders([8, 8, 8, 8, 8]);
    const [rest, parted] = [headsOf(stand), headsOf(stand, 2)];
    expect(parted[2]! - parted[1]!).toBeGreaterThan(rest[2]! - rest[1]! + 6);
  });
});

describe('Runner', () => {
  const run = (runner: Runner, seconds: number, dt = 1 / 60) => {
    const path: number[] = [];
    for (let t = 0; t < seconds; t += dt) {
      runner.step(dt);
      path.push(runner.x);
    }
    return path;
  };

  it('gives a little at the stop and comes to rest there', () => {
    const runner = new Runner();
    runner.send(true);
    const path = run(runner, 2.5);
    const furthest = Math.max(...path);
    expect(furthest).toBeGreaterThan(TRAVEL + 0.1);
    expect(furthest).toBeLessThan(TRAVEL + 3);
    expect(runner.x).toBe(TRAVEL);
    expect(runner.atRest).toBe(true);
  });

  it('shuts without ever going into the cabinet, and can be sent back on the way', () => {
    const runner = new Runner();
    runner.snap(true);
    runner.send(false);
    run(runner, 0.4);
    const halfway = runner.x;
    expect(halfway).toBeLessThan(TRAVEL);
    runner.send(true);
    expect(run(runner, 2.5).at(-1)).toBe(TRAVEL);
    runner.send(false);
    expect(Math.min(...run(runner, 2.5))).toBe(0);
    expect(runner.atRest).toBe(true);
  });

  it('moves alike at any frame rate', () => {
    const at = (dt: number) => {
      const runner = new Runner();
      runner.send(true);
      run(runner, 0.499, dt);
      return runner.x;
    };
    expect(Math.abs(at(1 / 120) - at(1 / 20))).toBeLessThan(1.5);
  });
});
