import type { ShelfBook } from '@turner/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import library from '../../../books/library.json';
import { lchToRgb } from '../src/color.ts';
import { contrastOf, designCover, GOLD, type CoverDesign } from '../src/design.ts';
import { paintBack, paintFront, paintSpine } from '../src/paint.ts';
import { finish, inSlices } from '../src/steps.ts';
import { studyPixels, type ImageStudy } from '../src/study.ts';
import { BlankCanvas, recorder } from './recorder.ts';

const book = (title: string, more: Partial<ShelfBook> = {}): ShelfBook => ({
  id: 'a',
  title,
  author: '',
  ...more,
});
const design = (of: ShelfBook, study?: ImageStudy) =>
  designCover(of, study && { src: 'banner.webp', study }).design!;

/** A picture of `width` by `height`, given as the colour at each point. */
function study(
  width: number,
  height: number,
  at: (x: number, y: number) => [number, number, number],
): ImageStudy {
  const rows = Math.max(2, Math.round((72 * height) / width));
  const pixels = new Uint8ClampedArray(72 * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < 72; x++) pixels.set([...at(x / 72, y / rows), 255], (y * 72 + x) * 4);
  }
  return studyPixels(pixels, 72, { width, height });
}
const checks = (hue: number) => (x: number, y: number) =>
  lchToRgb({ l: (Math.floor(x * 20) + Math.floor(y * 9)) % 2 ? 0.75 : 0.35, c: 0.1, h: hue });

const TITLES = [
  'x',
  'It',
  'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen',
  'https://example.org/a/very/long/path_with_many_parts/and-more',
  'Q'.repeat(200),
  '夜'.repeat(120),
  '春の庭、または雨の日の散歩について',
  'حديقة الليل والنهار',
  'Записки о северном ветре: дневник смотрителя маяка',
  '🎉🎉',
  '👩‍🚀 Mission notes 🚀',
  'A complete account of the proceedings of the committee for the improvement of footpaths, bridges and stiles in the lower valley, with an appendix on drainage and the letters relating to the gate',
  'ÀÉÎÕÜ Ångström',
  '   ',
];

describe('designCover', () => {
  it('depends on the book and nothing else', () => {
    const essay = book('On keeping bees', {
      author: 'Ada Marsh',
      category: 'Essays',
      wordCount: 12_000,
    });
    expect(designCover(essay)).toEqual(designCover(structuredClone(essay)));
    // Neither its place in the collection nor further work on its text.
    expect(design({ ...essay, id: 'b', wordCount: 15_000 })).toEqual(design(essay));
  });

  it('keeps typeface, colours and series when a note grows too long for a booklet', () => {
    const slim = design(book('On keeping bees', { category: 'Garden', wordCount: 300 }));
    const thick = design(book('On keeping bees', { category: 'Garden', wordCount: 30_000 }));
    expect(slim.binding).toBe('booklet');
    expect(thick.binding).not.toBe('booklet');
    expect(slim.face).toBe(thick.face);
    expect(slim.emblem).toEqual(thick.emblem);
    expect(slim.palette.second).toBe(thick.palette.second);
  });

  it('gives a category a family likeness, and its books faces of their own', () => {
    const designs = Array.from({ length: 24 }, (_, i) =>
      design(book(`Weekly review ${i}`, { category: 'Planning' })),
    );
    expect(
      new Set(designs.map(({ front, face, spine }) => `${front.layout} ${face} ${spine}`)).size,
    ).toBeLessThanOrEqual(2);
    expect(
      new Set(
        designs.map(
          (d) => `${d.palette.accent} ${JSON.stringify(d.front)} ${JSON.stringify(d.emblem)}`,
        ),
      ).size,
    ).toBeGreaterThan(12);
  });

  it('is varied across a library', () => {
    const designs = (library.books as ShelfBook[]).map((b) => design(b));
    expect(new Set(designs.map(({ front }) => front.layout)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(designs.map(({ palette }) => palette.accent)).size).toBeGreaterThanOrEqual(15);
  });

  it('takes the parts of a title apart', () => {
    const { words } = design(book('Brief: Harbour festival 2026-03-04', { category: 'Clients' }));
    expect(words).toMatchObject({
      kicker: 'Brief',
      title: 'Harbour festival',
      date: '4 March 2026',
    });
    expect(design(book('Frankenstein; or, The Modern Prometheus')).words).toMatchObject({
      title: 'Frankenstein',
      subtitle: 'Or, The Modern Prometheus',
    });
    expect(design(book('🚀 Launch')).words.title).toBe('Launch');
    expect(design(book('🚀 Launch')).emblem).toEqual({ emoji: '🚀' });
    expect(design(book('10:30 stand-up')).words.title).toBe('10:30 stand-up');
  });
});

describe('contrast', () => {
  const legible = ({ palette, gilt }: CoverDesign) => {
    expect(contrastOf(gilt ? GOLD : palette.paper, palette.accent)).toBeGreaterThanOrEqual(4.45);
    expect(contrastOf(palette.ink, palette.ground)).toBeGreaterThanOrEqual(7);
  };

  it('holds for every house style and any colour the owner picks', () => {
    for (let i = 0; i < 400; i++) legible(design(book(`Note ${i}`, { category: `c${i % 40}` })));
    for (const color of ['#000', '#ffffff', '#777777', '#ff0', '#00f', '#808000', '#ff0080']) {
      for (let i = 0; i < 12; i++) legible(design(book(`Note ${i}`, { color })));
    }
  });

  it('holds for pictures of any colour', () => {
    for (let i = 0; i < 36; i++) {
      for (const [w, h] of [
        [1500, 300],
        [1500, 600],
        [900, 1200],
        [200, 60],
      ] as const) {
        legible(design(book(`Picture ${i}`), study(w, h, checks((i / 36) * 2 * Math.PI))));
      }
    }
    legible(
      design(
        book('White'),
        study(1500, 500, () => [255, 255, 255]),
      ),
    );
    legible(
      design(
        book('Noise'),
        study(1500, 500, (x) => ((x * 72) % 2 < 1 ? [255, 255, 255] : [0, 0, 0])),
      ),
    );
  });
});

describe('pictures', () => {
  it('are printed as they are when they are the cover of a published book', () => {
    const novel = book('Emma', { author: 'Jane Austen', year: 1815 });
    expect(design(novel, study(1000, 1500, checks(1))).art?.layout).toBe('whole');
  });

  it('are never enlarged beyond their resolution in full colour', () => {
    for (let i = 0; i < 60; i++) {
      const { art } = design(book(`Small ${i}`), study(240, 100, checks(4)));
      expect(art!.treatment).toBe('screen');
      const large = design(book(`Large ${i}`), study(3000, 1000, checks(4))).art!;
      expect(large.treatment).toBe('color');
    }
  });

  it('that are gradients become paper, and those of one colour just that colour', () => {
    const gradient = study(1500, 500, (x) => [240 - 90 * x, 150, 120 + 60 * x]);
    expect(design(book('Dusk'), gradient).art?.layout).toBe('wash');
    const plain = design(
      book('Dusk'),
      study(1500, 500, () => [60, 90, 140]),
    );
    expect(plain.art).toBeUndefined();
    expect(plain.palette.accent).toBe(design(book('Dusk', { color: '#3c5a8c' })).palette.accent);
  });

  it('leave a complete design to fall back on', () => {
    const { fallback } = designCover(book('Dusk'), {
      src: 'x',
      study: study(1500, 500, checks(2)),
    });
    expect(fallback).toEqual(design(book('Dusk')));
  });
});

describe('lettering', () => {
  beforeAll(() => void vi.stubGlobal('OffscreenCanvas', BlankCanvas));
  afterAll(() => void vi.unstubAllGlobals());

  const sizes = [
    { width: 11, height: 17.5, thickness: 0.6 },
    { width: 14.5, height: 22.2, thickness: 1.1 },
    { width: 16, height: 24, thickness: 2.6 },
    { width: 23, height: 29, thickness: 6 },
  ];
  const drawnBy = (paint: typeof paintSpine, of: CoverDesign, size: (typeof sizes)[number]) => {
    const { ctx, drawn } = recorder();
    const width = paint === paintSpine ? size.thickness : size.width;
    // One pixel to the hundredth of a centimetre, somewhere on a larger canvas.
    paint(ctx, { x: 1000, y: 500, width: width * 100, height: size.height * 100 }, of, size);
    for (const { text, left, right, top, bottom } of drawn) {
      const where = `${of.front.layout}/${of.spine} "${text.slice(0, 30)}" on ${width} cm`;
      expect(left, where).toBeGreaterThan(999.5);
      expect(right, where).toBeLessThan(1000.5 + width * 100);
      expect(top, where).toBeGreaterThan(499.5);
      expect(bottom, where).toBeLessThan(500.5 + size.height * 100);
    }
    return drawn;
  };

  it('stays on the cover and is large enough to read, whatever the title', () => {
    const wide = study(1500, 400, checks(3));
    for (const [i, title] of TITLES.entries()) {
      for (const more of [
        {},
        {
          author: 'Maximiliane von Hohenstaufen-Wittelsbach and Bartholomew Featherstonehaugh',
          category: `c${i}`,
        },
        { category: 'Essays', author: 'Bo', date: '2026-02-01' },
        { category: 'Mystery' },
        { category: 'Fiction', author: '山田花子' },
        { category: 'Client work', wordCount: 200 },
      ]) {
        for (const size of sizes) {
          for (const art of [undefined, wide]) {
            const of = designCover(book(title, more), art && { src: 'x', study: art }, {
              size,
            }).design!;
            const front = drawnBy(paintFront, of, size);
            expect(
              Math.max(0, ...front.map((d) => d.size)),
              `${of.front.layout} ${title}`,
            ).toBeGreaterThanOrEqual(30);
            const spine = drawnBy(paintSpine, of, size);
            expect(Math.max(0, ...spine.map((d) => d.size))).toBeGreaterThanOrEqual(19);
            drawnBy(paintBack, of, size);
          }
        }
      }
    }
  });

  it('is left off spines that are too thin for it', () => {
    const size = { width: 14, height: 21, thickness: 0.5 };
    expect(
      drawnBy(paintSpine, designCover(book('Thin'), undefined, { size }).design!, size),
    ).toEqual([]);
  });
});

describe('inSlices', () => {
  it('gives the same result as working in one go, and lets others have their turn', async () => {
    function* work() {
      let sum = 0;
      for (let i = 0; i < 12; i++) {
        const until = performance.now() + 1;
        while (performance.now() < until);
        sum += i;
        yield;
      }
      return sum;
    }
    let turns = 0;
    const timer = setInterval(() => turns++, 1);
    expect(await inSlices(work(), 2)).toBe(finish(work()));
    clearInterval(timer);
    expect(turns).toBeGreaterThan(1);
  });
});
