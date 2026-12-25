import { describe, expect, it } from 'vitest';
import type { PageContact } from '../src/index.ts';
import { buzz, landing, Rig, sway, wander, type Conditions, type Path } from './feel.ts';

// The limits are about twice what the page does now, and well below what it did when its trembling
// could be felt: up to 11 mm and 30° in a slow drag, and rebounds of 6 mm on landing.

const ease = (t: number) => {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
};

const CONDITIONS: Conditions[] = [
  { display: 60, mouse: 125 },
  { display: 90, mouse: 1000 },
  { display: 120, mouse: 500, coalesced: false },
  { display: 144, mouse: 1000 },
];

/** Carries the page from the right to a place and holds it there. */
const holdAt =
  (x: number, y: number, z: number): Path =>
  (time) => {
    const s = ease((time - 0.1) / 0.6);
    return { x: 13 + (x - 13) * s, y: 1.6 + (y - 1.6) * s, z: 8 + (z - 8) * s };
  };

/** Carries the page across, at height z on the desk, in `duration` seconds. */
const carry =
  (z: number, duration: number): Path =>
  (time) => {
    const angle = 0.05 + 0.93 * Math.PI * Math.min(1, Math.max(0, (time - 0.1) / duration));
    return { x: 13 * Math.cos(angle), y: 1.6 + 6.5 * Math.sin(angle), z };
  };

describe.each(CONDITIONS)('at $display Hz with a mouse of $mouse Hz', (conditions) => {
  it.each([
    ['upright', 0, 13, 4],
    ['past upright', -4, 11, 6],
    ['folded back', 3, 2, 6],
    ['beyond reach', -2, 20, -9],
    ['close to the other stack', -10, 2, 6],
  ] as const)('comes to a standstill in a still hand, %s', (_, x, y, z) => {
    const frames = new Rig(conditions).play({ duration: 2.5, path: holdAt(x, y, z) });
    // The hand stops at 0.7 s. The last quarter of a millimetre, less than a pixel, may take a moment.
    expect(wander(frames, 1, 2.5)).toBeLessThan(2.5);
    expect(wander(frames, 1.6, 2.5)).toBeLessThan(0.15);
    expect(buzz(frames, 1, 2.5).peak).toBeLessThan(0.15);
  });

  it('does not pass on the tremor of a hand', () => {
    const rig = new Rig({ ...conditions, tremor: 1 });
    const { rms, flicker } = buzz(rig.play({ duration: 2.5, path: holdAt(-4, 11, 6) }), 1, 2.5);
    // A pixel of tremor is 0.4 mm on the desk.
    expect(rms).toBeLessThan(0.08);
    expect(flicker).toBeLessThan(0.4);
  });

  it.each([8, 0, -9])('follows a slow hand evenly, held at z = %i', (z) => {
    const frames = new Rig({ ...conditions, tremor: 0.5 }).play({
      duration: 3.3,
      path: carry(z, 3),
    });
    const { rms, peak, flicker } = buzz(frames, 0.2, 3);
    expect(rms).toBeLessThan(0.25);
    expect(peak).toBeLessThan(2);
    expect(flicker).toBeLessThan(4);
  });

  // Taken anywhere but at its edge, a page has a free part that can swing.
  it.each([
    ['at the middle', 8.5, 1],
    ['near the spine', 6, -2],
    ['by the corner', 13, 9],
  ] as const)('does not swing when taken %s', (_, x, z) => {
    for (const busy of [false, true]) {
      const path: Path = (t) => ({ x: x - 2 * x * ease((t - 0.1) / 1.2), y: 1.6, z });
      const frames = new Rig({ ...conditions, busy, tremor: 0.5 }).play({ duration: 1.8, path });
      expect(sway(frames, 0.1, 1.6)).toBeLessThan(busy ? 10 : 7);
    }
  });

  it('stays with the hand', () => {
    // Firm paper arches out beyond fingers that press it down over the spine, however slowly they move.
    const slow = new Rig(conditions).play({ duration: 4, path: carry(6, 4) });
    const lying = slow.filter(({ time, target }) => time > 0.3 && target.x < 12);
    for (const { held, target } of lying) expect(Math.abs(held.x - target.x)).toBeLessThan(3.1);
    const held = (x: number) => (lying.find(({ target }) => target.x < x) ?? lying.at(-1)!).held.x;

    const frames = new Rig(conditions).play({ duration: 1.5, path: carry(6, 1.2) });
    for (const { held: now, target, time } of frames) {
      if (time < 0.4 || time > 1.1) continue;
      // Beyond that, it is by now where the hand of 50 ms ago puts it, or nearly so after a missed frame.
      const before = frames.findLast((frame) => frame.time <= time - 0.05)!;
      expect(now.x).toBeLessThan(held(before.target.x) + 0.8);
      expect(now.x).toBeGreaterThan(held(target.x) - 1);
    }
  });

  it('floats down when let go upright', () => {
    const lift: Path = (t) =>
      t < 1.2 ? { x: 12 - 13.5 * ease((t - 0.1) / 0.8), y: 1.6, z: 4 } : null;
    const frames = new Rig(conditions).play({ duration: 5, path: lift });
    const free = frames.slice(frames.findLastIndex((frame) => frame.grabbed) + 1);
    const time = free.at(-1)!.time - free[0]!.time;
    expect(time).toBeGreaterThan(1);
    expect(time).toBeLessThan(1.8);
    const turned = (share: number) =>
      free.find(({ progress }) => Math.max(progress, 1 - progress) > share)!.time - free[0]!.time;
    // It gathers way slowly and is braked at the end.
    expect(turned(0.7)).toBeGreaterThan(0.45 * turned(0.95));
    expect(turned(0.99) - turned(0.9)).toBeGreaterThan(0.12);
  });

  it.each([
    ['clicked', undefined],
    [
      'flicked',
      (t) =>
        t < 0.1
          ? { x: 12, y: 1.6, z: 7 }
          : t < 0.28
            ? { x: 12 - 90 * (t - 0.1), y: 2 + 30 * (t - 0.1), z: 7 }
            : null,
    ],
    [
      'let go halfway',
      (t) =>
        t < 1.2
          ? { x: 12 - 14 * ease((t - 0.1) / 0.7), y: 1.6 + 10.4 * ease((t - 0.1) / 0.7), z: 6 }
          : null,
    ],
  ] as [string, Path | undefined][])('comes down softly when %s', (_, path) => {
    for (const leavesTurned of [20, 150]) {
      const frames = new Rig({ ...conditions, leavesTurned }).play({ duration: 4, path });
      const released = frames.findLastIndex((frame) => frame.grabbed) + 1;
      const { wobble, reversals, settle, jolt } = landing(frames, frames[released]!.time);
      expect(wobble).toBeLessThan(0.5);
      expect(reversals).toBeLessThanOrEqual(3);
      expect(settle).toBeLessThan(0.35);
      expect(jolt).toBeLessThan(60);
      expect(frames.at(-1)!.time).toBeLessThan(path ? 3 : 1.6);
    }
  });
});

describe('contact', () => {
  const listen = (path: Path | undefined, duration: number) => {
    const rig = new Rig({ display: 60, mouse: 500 });
    const heard: (Omit<PageContact, 'position' | 'jump'> | 'land')[] = [];
    rig.book.addEventListener('contact', ({ contact: { leaf, side, strength, leaves } }) =>
      heard.push({ leaf, side, strength, leaves }),
    );
    rig.book.addEventListener('motion', ({ motion }) => {
      if (motion.phase === 'land') heard.push('land');
    });
    rig.play({ duration, path });
    return heard;
  };

  it('is reported once, before the landing, and harder for a faster page', () => {
    const turned = listen(undefined, 2);
    expect(turned).toEqual([expect.objectContaining({ side: 'left', leaves: 1 }), 'land']);
    const laid = listen(
      (t) =>
        t < 2.5
          ? {
              x: 12 - 23.5 * ease((t - 0.1) / 2),
              y: 1.6 + 7 * Math.sin(Math.PI * 0.98 * ease((t - 0.1) / 2)),
              z: 6,
            }
          : null,
      4,
    );
    expect(laid).toEqual([expect.objectContaining({ side: 'left' }), 'land']);
    const strength = (heard: typeof turned) => (heard[0] as PageContact).strength;
    expect(strength(turned)).toBeGreaterThan(0.35);
    expect(strength(laid)).toBeLessThan(0.2);
  });
});
