import { describe, expect, it } from 'vitest';
import { fitTitle, opticalLeading, wrapEvenly } from '../src/lines.ts';

const monospace = (line: string) => line.length;
const box = { width: 100, height: 60, maxSize: 40, maxLines: 4 };

describe('fitTitle', () => {
  it('breaks where the type can be largest', () => {
    const { lines, size } = fitTitle(
      'The Age of Innocence',
      monospace,
      { ...box, height: 24 },
      0.8,
    );
    expect(lines).toEqual(['The Age of', 'Innocence']);
    expect(size).toBe(10);
  });

  it('never exceeds the box or the size limit', () => {
    for (const title of ['Emma', 'Twenty Thousand Leagues Under the Seas', 'It']) {
      const { lines, size } = fitTitle(title, monospace, box, 0.8);
      expect(Math.max(...lines.map(monospace)) * size).toBeLessThanOrEqual(100.0001);
      expect(lines.length * size * 0.8).toBeLessThanOrEqual(60.0001);
      expect(size).toBeLessThanOrEqual(40);
    }
  });

  it('honours forced breaks', () => {
    expect(fitTitle('The Age\nof Innocence', monospace, box, 0.8).lines).toEqual([
      'The Age',
      'of Innocence',
    ]);
  });
});

describe('opticalLeading', () => {
  it('ignores a descender that falls between ascenders', () => {
    const none = -Infinity;
    const below = [0, 0, 0, 30, 0, 0, 0];
    expect(opticalLeading(below, [70, 40, 40, 40, 40, 40, 70], 0)).toBe(70);
    expect(opticalLeading(below, [40, 40, 40, 70, 40, 40, 40], 0)).toBe(100);
    expect(opticalLeading(below, [none, none, none, none, none, none, none], 0)).toBe(0);
  });

  it('keeps the clearance diagonally as well as vertically', () => {
    expect(opticalLeading([30, -Infinity], [-Infinity, 70], 0)).toBe(0);
    expect(opticalLeading([30, -Infinity], [-Infinity, 70], 5.5)).toBeGreaterThan(105);
  });
});

describe('wrapEvenly', () => {
  const text = 'the quick brown fox jumps over the lazy dog and then sleeps in the sun all day';

  it('fits the measure and loses nothing', () => {
    const lines = wrapEvenly(text, monospace, 20);
    expect(lines.join(' ')).toBe(text);
    expect(Math.max(...lines.map(monospace))).toBeLessThanOrEqual(20);
  });

  it('does not strand the last word when the line above can spare one', () => {
    // First-fit wrapping would give "aaaa bbbb cccc" / "dd".
    expect(wrapEvenly('aaaa bbbb cccc dd', monospace, 14)).toEqual(['aaaa bbbb', 'cccc dd']);
  });

  it('gives an over-long word a line of its own', () => {
    expect(wrapEvenly('a incomprehensibilities b', monospace, 10)).toEqual([
      'a',
      'incomprehensibilities',
      'b',
    ]);
  });
});
