import { describe, expect, it } from 'vitest';
import { bulk, swell } from '../src/sound/jump.ts';
import { nextSoundMode, readSoundMode } from '../src/sound/mode.ts';
import { crowded, passing, rustling } from '../src/sound/paper.ts';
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

describe('rustling', () => {
  it('leaves a page eased over by hand all but silent, and grows with speed to a limit', () => {
    expect(rustling(0)).toBe(0);
    expect(rustling(8)).toBeLessThan(0.03);
    expect(rustling(50)).toBeGreaterThan(0.3);
    expect(rustling(1000)).toBe(1);
  });
});

describe('crowded', () => {
  it('lets a lone landing be heard whole and thins out a flurry', () => {
    expect(crowded(0, 5)).toBe(1);
    const heard: number[] = [];
    let last = -5;
    for (let now = 0; now < 1; now += 0.05) {
      const share = crowded(heard.length, now - last);
      if (share === 0) continue;
      heard.push(share);
      last = now;
    }
    expect(heard.length).toBeLessThanOrEqual(3);
    expect(heard).toEqual([...heard].sort((a, b) => b - a));
  });
});

describe('passing', () => {
  it('lets at most eight notebooks a second be heard, ever more softly', () => {
    expect(passing(0, 5)).toBe(1);
    const heard: number[] = [];
    let last = -5;
    for (let now = 0; now < 1; now += 0.02) {
      const share = passing(heard.length, now - last);
      if (share === 0) continue;
      heard.push(share);
      last = now;
    }
    expect(heard.length).toBeLessThanOrEqual(8);
    for (let i = 1; i < heard.length; i++) expect(heard[i]).toBeLessThan(heard[i - 1]!);
  });
});

describe('the rush of a jump', () => {
  it('is bigger for more leaves, up to a limit', () => {
    expect(bulk(1)).toBe(0);
    expect(bulk(20)).toBeGreaterThan(bulk(5));
    expect(bulk(1000)).toBe(1);
  });

  it('swells once and thins before the block lands', () => {
    const course = Array.from({ length: 101 }, (_, i) => swell(i / 100));
    const peak = course.indexOf(Math.max(...course));
    expect(course[0]).toBe(0);
    expect(peak).toBeGreaterThan(30);
    expect(peak).toBeLessThan(60);
    expect(course[100]).toBeLessThan(0.2);
    for (let i = 1; i < peak; i++) expect(course[i]).toBeGreaterThanOrEqual(course[i - 1]!);
  });

  it('goes on from the loudness of the jump it replaces', () => {
    expect(swell(0, 0.8)).toBeCloseTo(0.8);
    expect(swell(0.5, 0.8)).toBe(swell(0.5));
  });
});
