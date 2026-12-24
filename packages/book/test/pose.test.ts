import { describe, expect, it } from 'vitest';
import type { BookDimensions } from '@turner/core';
import { baseHeight, blockThickness, boardReach, solvePose } from '../src/pose.ts';
import { StackProfile } from '../src/stack-profile.ts';

const d: BookDimensions = {
  pageWidth: 14,
  pageHeight: 21,
  leafCount: 188,
  leafThickness: 0.0148,
  boardThickness: 0.28,
  boardSquare: 0.3,
};
const T = blockThickness(d);
const spreads = [0, 1, 5, 20, 47, 94, 141, 180, 187, 188];

function solve(leavesTurned: number, front = 1, back = 1) {
  const pose = solvePose(d, leavesTurned, front, back);
  const left = new StackProfile(d, 'left');
  const right = new StackProfile(d, 'right');
  left.update(pose);
  right.update(pose);
  return { pose, left, right };
}

describe('open book', () => {
  it.each(spreads)('divides the leaves between the stacks at spread %i', (s) => {
    const { left, right } = solve(s);
    expect(left.thickness).toBeCloseTo(s * d.leafThickness);
    expect(left.thickness + right.thickness).toBeCloseTo(T);
  });

  it.each(spreads)('keeps both pages joined at the gutter at spread %i', (s) => {
    const { pose, left, right } = solve(s);
    for (const profile of [left, right]) {
      expect(profile.x[profile.top]).toBeCloseTo(pose.gutterX, 4);
      expect(profile.y[profile.top]).toBeCloseTo(pose.gutterY, 4);
    }
  });

  it.each(spreads)('keeps every leaf at its full length at spread %i', (s) => {
    const { left, right } = solve(s);
    for (const p of [left, right]) {
      for (let layer = 0; layer < p.layers; layer++) {
        let length = 0;
        for (let i = 1; i < p.columns; i++) {
          const o = layer * p.columns + i;
          length += Math.hypot(p.x[o]! - p.x[o - 1]!, p.y[o]! - p.y[o - 1]!);
        }
        expect(length).toBeGreaterThan(d.pageWidth * 0.995);
        expect(length).toBeLessThan(d.pageWidth * 1.001);
      }
    }
  });

  it.each(spreads)('rests its boards on the desk, never below, at spread %i', (s) => {
    const { pose } = solve(s);
    const reach = boardReach(d);
    const b = d.boardThickness;
    const leftEdge =
      pose.leftHingeY + reach * Math.sin(pose.leftBoardAngle) + b * Math.cos(pose.leftBoardAngle);
    const rightEdge =
      pose.rightHingeY +
      reach * Math.sin(pose.rightBoardAngle) -
      b * Math.cos(pose.rightBoardAngle);
    for (const y of [leftEdge, rightEdge]) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(0.08);
    }
  });

  it('mirrors itself when the stacks change places', () => {
    const a = solve(40);
    const b = solve(d.leafCount - 40);
    for (let i = 0; i < a.left.x.length; i++) {
      expect(a.left.x[i]).toBeCloseTo(-b.right.x[i]!, 3);
      expect(a.left.y[i]).toBeCloseTo(b.right.y[i]!, 3);
    }
  });
});

describe('at any opening of either cover', () => {
  const poses = spreads.flatMap((s) =>
    [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1].flatMap((open) => [
      [s, open, 1],
      [s, 1, open],
    ]),
  );

  it.each(poses)(
    'spread %i, front %f, back %f: leaves stay in order and off the boards',
    (s, f, b) => {
      const { pose, left, right } = solve(s, f, b);
      for (const [p, hingeX, hingeY, angle, sign] of [
        [left, pose.leftHingeX, pose.leftHingeY, pose.leftBoardAngle, -1],
        [right, pose.rightHingeX, pose.rightHingeY, pose.rightBoardAngle, 1],
      ] as const) {
        if (p.thickness === 0) continue;
        const nx = -Math.sin(angle) * sign;
        const ny = Math.cos(angle) * sign;
        const depth = (o: number) => (p.x[o]! - hingeX) * nx + (p.y[o]! - hingeY) * ny;
        for (let i = 0; i < p.columns; i++) {
          // Beyond the joint, where board and leaf face each other.
          if (p.u[i]! < 0.25) continue;
          for (let layer = 0; layer < p.layers; layer++) {
            const o = layer * p.columns + i;
            expect(depth(o)).toBeGreaterThan(0);
            if (layer > 0) expect(depth(o)).toBeGreaterThan(depth(o - p.columns));
          }
        }
      }
    },
  );

  it.each(poses)('spread %i, front %f, back %f: the two pages do not cross', (s, f, b) => {
    const { left, right } = solve(s, f, b);
    if (left.thickness === 0 || right.thickness === 0) return;
    // Seen from the gutter, the left-hand page is always the further counter-clockwise.
    for (let u = 0.1; u <= 1; u += 0.1) {
      const l = { x: 0, y: 0 };
      const r = { x: 0, y: 0 };
      left.pointAt(u, l);
      right.pointAt(u, r);
      const gx = left.x[left.top]!;
      const gy = left.y[left.top]!;
      const cross = (r.x - gx) * (l.y - gy) - (r.y - gy) * (l.x - gx);
      const dot = (r.x - gx) * (l.x - gx) + (r.y - gy) * (l.y - gy);
      const angle = Math.atan2(cross, dot);
      if (Math.min(f, b) === 0) expect(Math.abs(angle)).toBeLessThan(0.02);
      else expect(angle < -2.5 ? angle + 2 * Math.PI : angle).toBeGreaterThan(-0.001);
    }
  });
});

it('stands a closed book flat, with a square block', () => {
  const { pose, left, right } = solve(0, 0, 1);
  expect(pose.leftHingeY).toBeCloseTo(baseHeight(d) + T, 0);
  expect(pose.leftBoardAngle).toBe(0);
  expect(left.thickness).toBe(0);
  expect(right.y[right.top + right.columns - 1]).toBeCloseTo(baseHeight(d) + T, 1);
  // Centred over the origin.
  expect(pose.shiftX).toBeCloseTo(-boardReach(d) / 2);
});
