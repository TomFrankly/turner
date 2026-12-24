import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../src/AdaptiveResolution.ts';
import { Spring } from '../src/spring.ts';

describe('Spring', () => {
  it('arrives without overshooting, whatever the frame rate', () => {
    for (const dt of [1 / 240, 1 / 60, 0.1, 1]) {
      const spring = new Spring(0, 10);
      let peak = 0;
      for (let t = 0; t < 3; t += dt) peak = Math.max(peak, spring.step(dt, 4));
      expect(peak).toBeLessThanOrEqual(10);
      expect(spring.value).toBeGreaterThan(9.99);
    }
  });
});

describe('AdaptiveResolution', () => {
  const feed = (resolution: AdaptiveResolution, ms: number, frames: number): void => {
    for (let i = 0; i < frames; i++) resolution.sample(ms);
  };

  it('drops on sustained slow frames, down to its floor', () => {
    const resolution = new AdaptiveResolution(1, 0.5, 1);
    feed(resolution, 40, 45);
    expect(resolution.ratio).toBeLessThan(0.8);
    feed(resolution, 40, 450);
    expect(resolution.ratio).toBe(0.5);
  });

  it('ignores isolated hitches and pauses', () => {
    const resolution = new AdaptiveResolution(1, 0.5, 1);
    for (let i = 0; i < 300; i++) resolution.sample(i % 10 === 0 ? 120 : 16);
    feed(resolution, 5000, 100);
    expect(resolution.ratio).toBe(1);
  });

  it('recovers when frames are fast, and backs off if that proves too much', () => {
    // A machine that can sustain 0.8 but no more.
    const resolution = new AdaptiveResolution(1, 0.5, 1);
    const changesIn = (seconds: number): number => {
      let changes = 0;
      for (let i = 0; i < 60 * seconds; i++) {
        if (resolution.sample(resolution.ratio > 0.8 ? 26 : 16.6)) changes++;
      }
      return changes;
    };
    const early = changesIn(120);
    changesIn(240);
    const late = changesIn(120);
    expect(late).toBeLessThan(early / 2);
    expect(resolution.ratio).toBeGreaterThan(0.6);
  });
});
