import type { ShelfBook } from '@turner/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { notebookDimensions } from '../src/notebook-size.ts';
import { designNotebook, paintNotebook } from '../src/notebook.ts';
import { layWriting } from '../src/written.ts';
import { BlankCanvas, recorder } from './recorder.ts';

beforeAll(() => {
  vi.stubGlobal('OffscreenCanvas', BlankCanvas);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const box = { width: 600, height: 300, max: 80, comfort: 40, lines: 3, leading: 1.2 };
const measure = (text: string) => text.length * 0.5;
const TITLES = [
  '',
  ' ',
  'Pie',
  'Pie  ',
  'Two  spaces between, and more words than a line can take',
  'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen',
  'Q'.repeat(200),
  'a long title '.repeat(15),
  'Family 👩‍👩‍👧 and flags 🇳🇴',
];

describe('a title that is being written', () => {
  it('has every character in one of its lines, all of them in the box', () => {
    for (const title of TITLES) {
      const { lines, size } = layWriting(title, measure, box);
      expect(lines.map(({ text }) => text).join('')).toBe(title);
      for (const { text, from } of lines) {
        expect(title.slice(from, from + text.length)).toBe(text);
        expect(measure(text.trimEnd()) * size).toBeLessThanOrEqual(box.width + 1e-6);
      }
      expect(lines.length * box.leading * size).toBeLessThanOrEqual(box.height);
    }
  });

  it('divides a word only when it would be too small otherwise', () => {
    const { lines, size } = layWriting('x'.repeat(20), measure, box);
    expect(lines).toHaveLength(1);
    expect(size).toBeGreaterThan(box.comfort);
    expect(layWriting('x'.repeat(50), measure, box).lines.length).toBeGreaterThan(1);
  });

  it('puts the caret back between the letters that it stood between, on every design', () => {
    const dimensions = notebookDimensions(3);
    const area = { x: 0, y: 0, width: 900, height: 1200 };
    for (let i = 0; i < 24; i++) {
      const book: ShelfBook = { id: `blank ${i}`, title: '', author: '' };
      const text = 'A Pie for a Long Table, and others';
      for (const offset of [0, 1, 5, 17, text.length]) {
        const writing = { text, selection: [offset, offset] as const, caret: true };
        const written = paintNotebook(recorder().ctx, area, designNotebook(book), dimensions, {
          writing,
        })!;
        const { x, y } = written.nib;
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(1);
        const found = written.offsetAt(x, y);
        // At the end of a line both the space there and the next line begin at the same place.
        expect(text.slice(Math.min(found, offset), Math.max(found, offset)).trim()).toBe('');
      }
    }
  });
});
