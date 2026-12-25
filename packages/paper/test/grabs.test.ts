import { describe, expect, it } from 'vitest';
import { bookAt } from './book-profiles.ts';
import { carry, type Lift } from './grabs.ts';
import type { PaperSheet } from '../src/index.ts';
import { FRAME } from './gestures.ts';

// A sheet hardly stretches, so it bends in one direction at a time and cannot dome up around the fingers.

const middle = bookAt(94);
const across = [0.97, 0.75, 0.55, 0.35];
const speeds = [
  ['slowly', 2],
  ['briskly', 0.35],
] as const;
const most = (lifts: Lift[], key: keyof Lift) => Math.max(...lifts.map((lift) => lift[key]));
/** How much higher the corner at the head is than the one at the foot, mm, a quarter of the way across. */
const lead = (u: number, v: number, duration: number) => {
  const { head, foot } = carry({ u, v, duration, side: 'right', ...middle }, 0.25).lifts.at(-1)!;
  return head - foot;
};

describe.each(speeds)('lifted %s', (_, duration) => {
  it.each(across.flatMap((u) => [0.45, 0.5, 0.55].map((v) => [u, v] as const)))(
    'comes up as one along the whole fore-edge when held in the middle (%f, %f)',
    (u, v) => {
      for (const { bow, bulge, gauss } of carry({ u, v, duration, side: 'right', ...middle }, 0.8)
        .lifts) {
        expect(bow).toBeLessThan(v === 0.5 ? 0.5 : 4);
        expect(bulge).toBeLessThan(v === 0.5 ? 0.5 : 4);
        expect(gauss).toBeLessThan(0.12);
      }
    },
  );

  it.each([4, 20, 180])('does so on either side with %i leaves turned', (turned) => {
    for (const side of ['left', 'right'] as const) {
      for (const u of [0.97, 0.45]) {
        const { lifts } = carry({ u, v: 0.5, duration, side, ...bookAt(turned) }, 0.8);
        expect(most(lifts, 'bow')).toBeLessThan(0.5);
        expect(most(lifts, 'bulge')).toBeLessThan(0.5);
      }
    }
  });

  it.each(across)('brings the fore-edge along when held at %f of the width', (u) => {
    for (const v of [0.5, 0.35, 0.2]) {
      for (const lift of carry({ u, v, duration, side: 'right', ...middle }, 0.6).lifts) {
        // At first the free part lags by its inertia; it must not lie there while the hand goes on.
        if (lift.held < 25) continue;
        expect(lift.middle).toBeGreaterThan(0.5 * lift.held);
        expect(lift.gauss).toBeLessThan(0.7);
      }
    }
  });

  it('lets a corner lead, the more the nearer it is held', () => {
    const leads = [0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2].map((v) => lead(0.97, v, duration));
    expect(Math.abs(leads[0]!)).toBeLessThan(1);
    expect(leads.at(-1)).toBeGreaterThan(8);
    for (let i = 1; i < leads.length; i++) {
      expect(leads[i]).toBeGreaterThan(leads[i - 1]! - 4);
      expect(leads[i]).toBeLessThan(leads[i - 1]! + 34);
    }
  });

  it.each([0.6, 0.45, 0.3])(
    'rises in line with the spine when held inside, at %f of the width',
    (u) => {
      for (const v of [0.05, 0.2, 0.35, 0.9]) {
        const { lifts } = carry({ u, v, duration, side: 'right', ...middle }, 0.6);
        for (const { head, foot, bow, gauss } of lifts) {
          expect(Math.abs(head - foot)).toBeLessThan(2);
          expect(bow).toBeLessThan(2);
          expect(gauss).toBeLessThan(0.05);
        }
      }
    },
  );
});

it('treats head and foot alike', () => {
  for (const v of [0.1, 0.3]) expect(lead(0.97, v, 0.7)).toBeCloseTo(-lead(0.97, 1 - v, 0.7), 0);
});

it.each([0.9, 0.5].flatMap((u) => [0.5, 0.3, 0.1].map((v) => [u, v] as const)))(
  'does not jump when taken out of the air at (%f, %f)',
  (u, v) => {
    const fly = (frames: number) => {
      const { sheet } = carry({ u: 0.97, v: 0.05, duration: 2, side: 'right', ...middle }, 0.3);
      sheet.release();
      for (let frame = 0; frame < frames; frame++) sheet.step(FRAME);
      return sheet;
    };
    const steps = (sheet: PaperSheet) => {
      const before = sheet.positions.slice();
      sheet.step(FRAME);
      return sheet.positions.map((p, i) => p - before[i]!);
    };
    const longest = (step: Float32Array | Float64Array) => {
      let most = 0;
      for (let i = 0; i < step.length; i += 3)
        most = Math.max(most, Math.hypot(step[i]!, step[i + 1]!, step[i + 2]!));
      return most;
    };

    // Once it has unbent, a page moves little.
    const calm = fly(20);
    calm.grab(u, v);
    for (let frame = 0; frame < 12; frame++) expect(longest(steps(calm))).toBeLessThan(0.6);

    // While it still unbends it moves anyway; being taken changes that only a little.
    const free = steps(fly(3));
    const taken = fly(3);
    taken.grab(u, v);
    expect(longest(steps(taken).map((step, i) => step - free[i]!))).toBeLessThan(0.6);
  },
);
