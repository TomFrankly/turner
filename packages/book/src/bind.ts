import type { BookDimensions } from '@turner/core';
import { isNotebook } from '@turner/cover/notebook-size';
import type { JacketArt } from './artwork.ts';
import { Binding } from './binding.ts';
import { CoilBinding, type NotebookArt } from './coil-binding.ts';

export type BookBinding = Binding | CoilBinding;

/** Covers for a book of these dimensions, which say whether it is a notebook (`notebookDimensions`). */
export function bindBook(dimensions: BookDimensions, cover: JacketArt | NotebookArt): BookBinding {
  if (isNotebook(dimensions) !== 'plastic' in cover)
    throw new TypeError('A notebook takes the artwork of a notebook, and a bound book a jacket');
  return 'plastic' in cover ? new CoilBinding(dimensions, cover) : new Binding(dimensions, cover);
}
