import { describe, expect, it } from 'vitest';
import type { ShelfBook } from '@turner/core';
import {
  bindingOf,
  deriveColor,
  deriveSize,
  isPamphlet,
  parseColor,
  syntheticLibrary,
} from '../src/index.ts';

const book = (rest: Partial<ShelfBook> = {}): ShelfBook => ({
  id: 'x',
  title: 'The Age of Innocence',
  author: 'Edith Wharton',
  year: 1920,
  category: 'Fiction',
  ...rest,
});

describe('deriveSize', () => {
  it('gives believable books', () => {
    const sizes = syntheticLibrary(3000).map(deriveSize);
    for (const { width, height, thickness } of sizes) {
      expect(width).toBeGreaterThan(10);
      expect(height).toBeLessThan(30);
      expect(height / width).toBeGreaterThan(1.15);
      expect(height / width).toBeLessThan(1.7);
      expect(thickness).toBeGreaterThan(0.75);
      expect(thickness).toBeLessThan(8);
    }
    expect(new Set(sizes.map((s) => s.height)).size).toBeGreaterThan(100);
  });

  it('depends on the work, not on its id or how its author is written', () => {
    const size = deriveSize(book());
    expect(deriveSize(book({ id: 'y' }))).toEqual(size);
    expect(deriveSize(book({ author: 'Wharton, Edith' }))).toEqual(size);
    expect(deriveColor(book({ author: 'Wharton, Edith' }))).toBe(deriveColor(book()));
  });

  it('grows with length, more slowly once the paper turns thin', () => {
    const size = { width: 14, height: 21 };
    const thickness = (pageCount: number) => deriveSize(book({ pageCount, size })).thickness;
    const steps = [40, 100, 300, 480, 500, 900, 1500, 3000, 5000].map(thickness);
    expect(steps).toEqual(steps.toSorted((a, b) => a - b));
    expect(thickness(1500)).toBeLessThan(6);
    expect(deriveSize(book({ wordCount: 200_000, size })).thickness).toBeGreaterThan(
      deriveSize(book({ wordCount: 50_000, size })).thickness,
    );
  });

  it('keeps known dimensions, and the proportions where only one is known', () => {
    expect(deriveSize(book({ size: { width: 15, height: 20, thickness: 4 } }))).toEqual({
      width: 15,
      height: 20,
      thickness: 4,
    });
    const natural = deriveSize(book());
    const tall = deriveSize(book({ size: { height: 30 } }));
    expect(tall.width / 30).toBeCloseTo(natural.width / natural.height, 2);
  });

  it('survives nonsense', () => {
    const sizes = [
      book({ pageCount: -4, wordCount: NaN }),
      book({ size: { width: 0, height: Infinity, thickness: 1e9 } }),
      book({ title: '', author: '' }),
      book({ pageCount: 1e12 }),
    ].map(deriveSize);
    for (const size of sizes)
      for (const side of Object.values(size)) {
        expect(side).toBeGreaterThan(0);
        expect(side).toBeLessThanOrEqual(60);
      }
  });

  it('stitches a few pages into a pamphlet, without boards', () => {
    const note = book({ wordCount: 180 });
    expect(isPamphlet(note)).toBe(true);
    expect(deriveSize(note).thickness).toBeCloseTo(0.3, 2);
    expect(bindingOf(note)).toMatchObject({ boardSquare: 0, leafCount: 6 });
    expect(deriveSize(book({ wordCount: 6000 })).thickness).toBeLessThan(0.5);
    expect(deriveSize(book({ pageCount: 25 })).thickness).toBeGreaterThan(0.7);
    // Of unknown length, a book is taken for a book.
    expect(isPamphlet(book({}))).toBe(false);
  });

  it('matches the book that the reader binds', () => {
    // 5.5 by 8.25 inches, 362 pages: the reader's page and paper.
    const known = book({ pageCount: 362, size: { width: 14.86, height: 21.6 } });
    const binding = bindingOf(known);
    expect(binding.pageWidth).toBeCloseTo(13.97, 2);
    expect(binding.pageHeight).toBeCloseTo(20.96, 2);
    expect(binding.leafCount).toBe(181);
    expect(binding.leafThickness).toBeCloseTo(0.0125, 4);
    // A layout of another length still fills the same covers.
    const relaid = bindingOf(known, 150);
    expect(relaid.leafCount * relaid.leafThickness).toBeCloseTo(181 * 0.0125, 1);
  });
});

describe('colours', () => {
  it('keeps a usable colour and replaces the rest with cloth', () => {
    expect(deriveColor(book({ color: 'rgb(10 20 30)' }))).toBe('rgb(10 20 30)');
    expect(deriveColor(book({ color: 'no such colour' }))).toMatch(/^#[\da-f]{6}$/);
  });

  it('reads the usual notations', () => {
    for (const css of ['#f00', '#ff0000', '#ff0000ff', 'rgb(255, 0, 0)', 'hsl(0 100% 50%)', 'Red'])
      expect(parseColor(css)?.map(Math.round), css).toEqual([255, 0, 0]);
    expect(parseColor('rgb(1, 2)')).toBeUndefined();
  });
});
