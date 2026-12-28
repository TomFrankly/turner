import type { ShelfBook } from '@turner/core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { coilOf, notebookDimensions } from '../src/notebook-size.ts';
import { designNotebook, paintNotebook } from '../src/notebook.ts';
import { BlankCanvas, recorder } from './recorder.ts';

beforeAll(() => {
  vi.stubGlobal('OffscreenCanvas', BlankCanvas);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const TITLES = [
  'x',
  'Meeting notes: Harbour festival',
  'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen',
  'Q'.repeat(200),
  '夜'.repeat(120),
  'حديقة الليل والنهار',
  '🎉🎉',
  'A complete account of the proceedings of the committee for the improvement of footpaths, bridges and stiles in the lower valley, with an appendix on drainage',
  '   ',
];
const notes = TITLES.flatMap((title) =>
  Array.from({ length: 8 }, (_, i): ShelfBook => ({
    id: `${title} ${i}`,
    title,
    author: '',
    date: '2024-05-14',
    ...(i % 2 === 0 && { icon: { emoji: '⛵' }, category: 'Minutes' }),
  })),
);
const dimensions = notebookDimensions(40);

it('designs the same front for a note each time, and every kind of label for some', () => {
  for (const note of notes) expect(designNotebook(note)).toEqual(designNotebook({ ...note }));
  expect(new Set(notes.map((note) => designNotebook(note).label)).size).toBe(3);
  expect(designNotebook({ ...notes[0]!, color: '#336699' }).plastic).toBe('#336699');
});

it('keeps all text on the cover and clear of the holes, at any size', () => {
  const { inset, hole } = coilOf(dimensions);
  for (const width of [40, 512]) {
    const height = (width * 21.2) / 14.9;
    const scale = width / 14.9;
    for (const note of notes) {
      const { ctx, drawn } = recorder();
      paintNotebook(ctx, { x: 0, y: 0, width, height }, designNotebook(note), dimensions);
      expect(drawn.length).toBeGreaterThan(1);
      for (const { text, left, right, top, bottom } of drawn) {
        expect(left, text).toBeGreaterThan((inset + hole.width / 2 + 0.3) * scale);
        expect(right, text).toBeLessThan(width);
        expect(top, text).toBeGreaterThan(0);
        expect(bottom, text).toBeLessThan(height);
      }
    }
  }
});
