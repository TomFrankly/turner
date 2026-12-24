import { describe, expect, it } from 'vitest';
import { breakLines, type Breakpoint } from '../src/linebreak.ts';
import { breakTitle } from '../src/compose.ts';
import { leadInLength } from '../src/initial.ts';
import { roman } from '../src/typesetter.ts';

/** Breakpoints for words of the given widths, separated by spaces. */
function words(widths: number[]): Breakpoint[] {
  const plain = { endHang: 0, startHang: 0, penalty: 0, hyphen: false };
  const breaks: Breakpoint[] = [
    { ...plain, endWidth: 0, startWidth: 0, endSpaces: 0, startSpaces: 0 },
  ];
  let width = 0;
  widths.forEach((w, i) => {
    width += w;
    breaks.push({ ...plain, endWidth: width, startWidth: width, endSpaces: i, startSpaces: i + 1 });
  });
  return breaks;
}

const options = {
  measure: () => 100,
  space: { natural: 5, stretch: 3, shrink: 2 },
  expansion: 0,
  maxConsecutiveHyphens: 2,
  minLastLine: 0,
};

describe('breakLines', () => {
  it('beats first-fit breaking when a tight line now spares a loose one later', () => {
    const widths = [30, 30, 28, 9, 32, 48, 40, 20];
    const best = [...breakLines(words(widths), options).values()].sort(
      (a, b) => a.demerits - b.demerits,
    )[0]!;
    // Exhaustive search over every set of breaks agrees.
    let least = Infinity;
    for (let mask = 0; mask < 1 << (widths.length - 1); mask++) {
      let total = 0;
      let line: number[] = [];
      widths.forEach((w, i) => {
        line.push(w);
        const final = i === widths.length - 1;
        if (!final && !(mask & (1 << i))) return;
        const gaps = line.length - 1;
        const slack = 100 - line.reduce((a, b) => a + b, 0) - gaps * 5;
        const ratio = slack >= 0 ? (final ? 0 : slack / (gaps * 3)) : slack / (gaps * 2);
        total +=
          ratio < -1 || !Number.isFinite(ratio) ? Infinity : (10 + 100 * Math.abs(ratio) ** 3) ** 2;
        line = [];
      });
      least = Math.min(least, total);
    }
    // The breaker also weighs changes of tightness between lines, so it may only pay more.
    expect(best.demerits).toBeGreaterThanOrEqual(least - 1e-6);
    expect(best.demerits).toBeLessThanOrEqual(least + 3000 * widths.length);
  });

  it('offers more than one line count for a long paragraph', () => {
    const widths = Array.from({ length: 200 }, (_, i) => 8 + ((i * 7) % 23));
    expect(breakLines(words(widths), options).size).toBeGreaterThan(1);
  });

  it('still sets a word wider than the column', () => {
    const settings = breakLines(words([40, 180, 30]), options);
    expect(settings.size).toBeGreaterThan(0);
  });
});

describe('display setting', () => {
  it('does not end a line of a title on a weak word', () => {
    expect(breakTitle('The Age of Innocence', 14, (t) => t.length)).toEqual([
      'The Age',
      'of Innocence',
    ]);
  });

  it('ends the small-capital lead-in at a phrase', () => {
    expect(
      'n a January evening of the early'.slice(0, leadInLength('n a January evening of the early')),
    ).toBe('n a January evening');
    expect(leadInLength('ell, she said')).toBe('ell,'.length);
  });

  it('numbers front matter', () => {
    expect([1, 4, 9, 14, 40, 99].map(roman)).toEqual(['i', 'iv', 'ix', 'xiv', 'xl', 'xcix']);
  });
});
