import { PaperSheet } from '@turner/paper';
import { describe, expect, it } from 'vitest';
import { GRIDS } from '../src/flying-leaf.ts';
import { solvePose } from '../src/pose.ts';
import { StackProfile } from '../src/stack-profile.ts';

const d = {
  pageWidth: 14,
  pageHeight: 21,
  leafCount: 188,
  leafThickness: 0.012,
  boardThickness: 0.25,
  boardSquare: 0.3,
};
const FRAME = 1 / 60;

/** Turns one leaf while the binding shifts under it, as in the reader. */
function turn(detail: keyof typeof GRIDS, spread: number, side: 'left' | 'right') {
  const left = new StackProfile(d, 'left');
  const right = new StackProfile(d, 'right');
  let weight = spread;
  let pose = solvePose(d, weight, 1, 1);
  const lay = () => {
    left.update(pose);
    right.update(pose);
  };
  lay();
  const sheet = new PaperSheet({
    width: d.pageWidth,
    height: d.pageHeight,
    columns: GRIDS[detail][0],
    rows: GRIDS[detail][1],
    support: {
      heightAt: (x) => Math.max(0, (x < pose.gutterX ? left : right).heightAt(x)),
      restPoint: (at, u, out) => (at === 'left' ? left : right).pointAt(u, out),
    },
    spine: { x: pose.gutterX, y: pose.gutterY },
    side: side === 'left' ? 'right' : 'left',
  });
  sheet.turnTo(side);
  const goal = spread + (side === 'left' ? 1 : -1);
  let time = 0;
  while (!sheet.atRest && time < 4) {
    weight += (goal - weight) * 0.1;
    if (Math.abs(goal - weight) < 0.01) weight = goal;
    pose = solvePose(d, weight, 1, 1, pose);
    lay();
    sheet.setSpine(pose.gutterX, pose.gutterY);
    sheet.step(FRAME);
    time += FRAME;
  }

  const profile = side === 'left' ? left : right;
  const point = { x: 0, y: 0 };
  let farthest = 0;
  for (let i = 0; i < sheet.columns * sheet.rows; i++) {
    profile.pointAt((i % sheet.columns) / (sheet.columns - 1), point);
    farthest = Math.max(
      farthest,
      Math.hypot(sheet.positions[i * 3]! - point.x, sheet.positions[i * 3 + 1]! - point.y),
    );
  }
  return { time, farthest };
}

describe.each(['fine', 'coarse'] as const)('a %s sheet landing', (detail) => {
  it.each(
    [1, 20, 50, 94, 140, 170, 186].flatMap((s) => [[s, 'left'] as const, [s, 'right'] as const]),
  )('at spread %i on the %s settles into the shape of the stack', (spread, side) => {
    const { time, farthest } = turn(detail, spread, side);
    expect(time).toBeLessThan(1.45);
    expect(farthest).toBeLessThan(0.15);
  });
});
