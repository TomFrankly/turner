import { CM_PER_POINT, type BookDimensions } from '@octavo/core';
import { resolveStyle } from '@octavo/typeset';
import type { BookManifest } from './manifest.ts';

/** Used for a manifest that does not say how long its book is, cm-true only after layout. */
const TYPICAL_PAGE_COUNT = 320;

/** The physical book: the style's page, on a bulky antique wove such as novels of the 1920s used. */
export function bookDimensions(
  manifest: BookManifest,
  pageCount = manifest.pages ?? TYPICAL_PAGE_COUNT,
): BookDimensions {
  const { trim } = resolveStyle(manifest.style);
  return {
    pageWidth: trim.width * CM_PER_POINT,
    pageHeight: trim.height * CM_PER_POINT,
    leafCount: Math.ceil(pageCount / 2),
    leafThickness: 0.0125,
    boardThickness: 0.28,
    boardSquare: 0.32,
  };
}
