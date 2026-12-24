import { describe, expect, it } from 'vitest';
import { contrast, lchToRgb, luminance, parseHex, rgbToLch, type Rgb } from '../src/color.ts';
import { paletteFromPixels, paletteFromTitle } from '../src/palette.ts';

/** RGBA pixels made up of each colour repeated `count` times. */
const pixels = (...runs: [color: Rgb, count: number][]) =>
  new Uint8ClampedArray(
    runs.flatMap(([color, count]) => Array.from({ length: count }, () => [...color, 255]).flat()),
  );

const contrastOf = (a: string, b: string) =>
  contrast(luminance(parseHex(a)), luminance(parseHex(b)));

describe('colour conversion', () => {
  it('round-trips through OKLCH', () => {
    for (const rgb of [
      [179, 58, 37],
      [0, 0, 0],
      [255, 255, 255],
      [18, 90, 200],
    ] as Rgb[]) {
      expect(lchToRgb(rgbToLch(rgb))).toEqual(rgb);
    }
  });
});

describe('paletteFromPixels', () => {
  const varnish: Rgb = [140, 115, 70];

  it('finds a small vivid passage in a varnished painting', () => {
    const { accent } = paletteFromPixels(pixels([varnish, 950], [[190, 60, 40], 50]));
    const [r, g, b] = parseHex(accent);
    expect(r).toBeGreaterThan(2 * g);
    expect(r).toBeGreaterThan(2 * b);
  });

  it('keeps type legible whatever the painting', () => {
    const paintings = [
      pixels([[255, 240, 60], 100]),
      pixels([[250, 250, 250], 100]),
      pixels([[5, 5, 5], 100]),
      pixels([[180, 230, 255], 90], [[255, 180, 200], 10]),
    ];
    for (const painting of paintings) {
      const { ground, accent, ink, paper } = paletteFromPixels(painting);
      expect(contrastOf(accent, ground)).toBeGreaterThan(4.4);
      expect(contrastOf(ink, ground)).toBeGreaterThan(7);
      expect(contrastOf(paper, accent)).toBeGreaterThan(4.4);
    }
  });
});

describe('paletteFromTitle', () => {
  it('is stable for a title and varied across titles', () => {
    const titles = ['Emma', 'Dracula', 'Walden', 'Middlemarch', 'Moby-Dick', 'Jane Eyre'];
    expect(paletteFromTitle('Emma')).toEqual(paletteFromTitle('Emma'));
    expect(new Set(titles.map((t) => paletteFromTitle(t).accent)).size).toBeGreaterThan(2);
  });
});
