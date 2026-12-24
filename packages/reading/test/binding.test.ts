import { BookObject, type JacketArt } from '@turner/book';
import type { BookDimensions, ShelfBook } from '@turner/core';
import { bindingOf, deriveSize } from '@turner/library';
import { Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const panel = { width: 10, height: 10 };
const cover = {
  front: panel,
  spine: panel,
  back: panel,
  clothColor: '#234',
  endpaperColor: '#eee',
} as unknown as JacketArt;

function closedSize(dimensions: BookDimensions) {
  const book = new BookObject({
    dimensions,
    rasterizer: { pageCount: 0, aspect: 1.5, rasterize: () => new Promise(() => {}) },
    cover,
  });
  const { x, y, z } = book.closedBounds.getSize(new Vector3());
  book.dispose();
  return { width: x, height: z, thickness: y };
}

describe('a book taken from its shelf', () => {
  beforeAll(() => {
    // The binding samples the edge of its jacket for the colour of the flaps.
    const context = {
      drawImage() {},
      getImageData: () => ({ data: new Uint8ClampedArray(64) }),
    };
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  });
  afterAll(() => vi.unstubAllGlobals());

  const books: Pick<ShelfBook, 'size' | 'pageCount'>[] = [
    { pageCount: 362, size: { width: 14.86, height: 21.6 } },
    { pageCount: 48 },
    { pageCount: 1200 },
    { pageCount: 200, size: { width: 24, height: 30 } },
    { pageCount: 90, size: { width: 9, height: 14, thickness: 3 } },
  ];
  it.each(books)('keeps its size: %o', (known) => {
    const book: ShelfBook = { id: 'b', title: 'Title', author: 'Author', ...known };
    const size = deriveSize(book);
    const bound = closedSize(bindingOf(book));
    // Half a millimetre, which is less than a pixel at arm's length.
    for (const side of ['width', 'height', 'thickness'] as const)
      expect(Math.abs(bound[side] - size[side]), side).toBeLessThan(0.05);
  });
});
