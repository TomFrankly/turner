import { describe, expect, it } from 'vitest';
import { nextSoundMode, readSoundMode } from '../src/sound/mode.ts';
import { detune, Shuffle, wander, type Excerpt } from '../src/sound/variety.ts';

/** A repeatable stand-in for Math.random (mulberry32). */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

describe('sound setting', () => {
  it('carries over the switch that earlier versions remembered', () => {
    expect(readSoundMode(true)).toBe('pages');
    expect(readSoundMode(false)).toBe('off');
  });

  it('keeps a remembered mode, and starts with pages where there is none or it makes no sense', () => {
    for (const mode of ['off', 'pages', 'room'] as const) expect(readSoundMode(mode)).toBe(mode);
    for (const nonsense of [undefined, null, 'loud', 1, {}])
      expect(readSoundMode(nonsense)).toBe('pages');
  });

  it('goes round every mode, silence straight after the room', () => {
    expect(nextSoundMode('off')).toBe('pages');
    expect(nextSoundMode('pages')).toBe('room');
    expect(nextSoundMode('room')).toBe('off');
  });
});

describe('Shuffle', () => {
  it.each([2, 3, 10])('never deals one of %i twice running, and deals all equally', (count) => {
    const shuffle = new Shuffle(count, seeded(count));
    const dealt = Array.from({ length: count * 200 }, () => shuffle.next());
    expect(dealt.some((n, i) => n === dealt[i - 1])).toBe(false);
    for (let n = 0; n < count; n++) expect(dealt.filter((d) => d === n)).toHaveLength(200);
  });

  it('manages with a single choice', () => {
    const shuffle = new Shuffle(1);
    expect([shuffle.next(), shuffle.next()]).toEqual([0, 0]);
  });
});

describe('detune', () => {
  it('stays within its semitones', () => {
    const random = seeded(1);
    for (let i = 0; i < 500; i++) {
      const semitones = 12 * Math.log2(detune(0.9, 1.5, random) / 0.9);
      expect(Math.abs(semitones)).toBeLessThanOrEqual(1.5);
    }
  });
});

describe('wander', () => {
  it('stays inside the recording and never begins again near where it last began', () => {
    const random = seeded(7);
    let last: Excerpt | undefined;
    for (let i = 0; i < 1000; i++) {
      const next = wander(40, last, random);
      expect(next.offset).toBeGreaterThanOrEqual(0);
      expect(next.offset + next.seconds).toBeLessThanOrEqual(40 + 1e-9);
      if (last) expect(Math.abs(next.offset - last.offset)).toBeGreaterThanOrEqual(4 - 1e-9);
      last = next;
    }
  });

  it('visits the whole of it', () => {
    const random = seeded(3);
    const heard = new Set<number>();
    let last: Excerpt | undefined;
    for (let i = 0; i < 300; i++) {
      last = wander(40, last, random);
      for (let s = Math.ceil(last.offset); s < last.offset + last.seconds; s++) heard.add(s);
    }
    expect(heard.size).toBeGreaterThanOrEqual(39);
  });
});
