import { BookObject, type JacketArt } from '@turner/book';
import type { BookDimensions, ShelfBook } from '@turner/core';
import { bindingOf, deriveSize } from '@turner/library';
import { Box3, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { newPose, placeClosed, poseOf } from '../src/pose.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const panel = { width: 10, height: 10 };
const cover = {
  front: panel,
  spine: panel,
  back: panel,
  clothColor: '#234',
  endpaperColor: '#eee',
} as unknown as JacketArt;

const bind = (dimensions: BookDimensions, initialPage = 0) =>
  new BookObject({
    dimensions,
    rasterizer: { pageCount: 0, aspect: 1.5, rasterize: () => new Promise(() => {}) },
    cover,
    initialPage,
  });

function closedSize(dimensions: BookDimensions) {
  const book = bind(dimensions);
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

  const books: Pick<ShelfBook, 'size' | 'pageCount' | 'wordCount'>[] = [
    { pageCount: 362, size: { width: 14.86, height: 21.6 } },
    { pageCount: 48 },
    { pageCount: 24 },
    { pageCount: 6 },
    { wordCount: 5000, size: { width: 21, height: 29.7 } },
    { size: { thickness: 0.3 }, pageCount: 80 },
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

  it.each(['front', 'back'] as const)('lies exactly where it is put, shut on its %s', (side) => {
    const dimensions = bindingOf({ id: 'b', title: 'T', author: 'A', pageCount: 120 });
    const book = bind(dimensions, side === 'back' ? 2 * dimensions.leafCount : 0);
    if (side === 'back') {
      book.open();
      for (let i = 0; i < 600; i++) book.update(1 / 60);
      book.close('back');
      for (let i = 0; i < 600; i++) book.update(1 / 60);
    }
    expect(book.state.phase).toBe('closed');
    expect(book.state.cover).toBe(side);

    const pose = {
      position: new Vector3(12, 40, -70),
      quaternion: new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 1.3),
      size: { width: 13, height: 20, thickness: 2 },
    };
    placeClosed(book, pose, side === 'back');
    const read = poseOf(book, side === 'back', newPose());
    expect(read.position.distanceTo(pose.position)).toBeLessThan(1e-9);

    // The jacket itself, vertex by vertex, in the axes of the pose.
    book.updateMatrixWorld(true);
    const home = new Matrix4()
      .compose(pose.position, pose.quaternion, new Vector3(1, 1, 1))
      .invert();
    const extent = new Box3();
    const point = new Vector3();
    book.binding.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const { position } = object.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
        extent.expandByPoint(point.applyMatrix4(home));
      }
    });
    expect(extent.min.distanceTo(new Vector3(-6.5, 0, -10))).toBeLessThan(0.05);
    expect(extent.max.distanceTo(new Vector3(6.5, 2, 10))).toBeLessThan(0.05);
  });
});
