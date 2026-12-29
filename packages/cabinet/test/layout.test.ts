import { describe, expect, it } from 'vitest';
import { fanOut } from '../src/fan.ts';
import { heightOf, legible, planCabinets, TRAVEL } from '../src/layout.ts';
import { headsOf, standFolders } from '../src/leaning.ts';
import { Runner } from '../src/runner.ts';
import { fanFrame, fanOverflow, fanView, roomView } from '../src/views.ts';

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

describe('fanOut', () => {
  it.each([1, 2, 8, 13, 24])('leaves the title of each of %i notebooks uncovered', (count) => {
    for (const { width, height } of [WIDE, PHONE]) {
      const { places } = fanOut(count, width / height);
      expect(places).toHaveLength(count);
      for (const [i, a] of places.entries())
        for (const b of places.slice(i + 1))
          expect(Math.abs(a.x - b.x) > 14.8 || Math.abs(a.y - b.y) > 14).toBe(true);
    }
  });

  it('has fewer columns in a tall picture than in a wide one', () => {
    expect(fanOut(8, 390 / 624).columns).toBeLessThan(fanOut(8, 1.7).columns);
  });

  it('can be looked at from top to bottom when it is larger than the picture', () => {
    const fan = fanOut(24, 390 / 420);
    const small = { width: 390, height: 420 };
    const frame = fanFrame({ cabinet: 0, row: 1, x: 0 }, fan, 30);
    const over = fanOverflow(fan, small);
    expect(over).toBeGreaterThan(0);
    const [top, foot] = [fanView(frame, fan, small, 0), fanView(frame, fan, small, over)];
    expect(top.target.distanceTo(foot.target)).toBeCloseTo(over);
    expect(top.target.y).toBeGreaterThan(foot.target.y);
  });
});
