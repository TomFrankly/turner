import { CM_PER_POINT, type BookDimensions } from '@turner/core';
import { resolveStyle, type StyleOverrides } from '@turner/typeset/style';

/** Used for a text that does not say how long its book is, true only after layout. */
export const TYPICAL_PAGE_COUNT = 320;

/** The physical book: the style's page, on a bulky antique wove such as novels of the 1920s used. */
export function bookDimensions(
  text: { style?: StyleOverrides | undefined; pages?: number | undefined },
  pageCount = text.pages ?? TYPICAL_PAGE_COUNT,
): BookDimensions {
  const { trim } = resolveStyle(text.style);
  return {
    pageWidth: trim.width * CM_PER_POINT,
    pageHeight: trim.height * CM_PER_POINT,
    leafCount: Math.ceil(pageCount / 2),
    leafThickness: 0.0125,
    boardThickness: 0.28,
    boardSquare: 0.32,
  };
}

/** Size of the panels of a jacket for these boards, cm. */
export function jacketSize(dimensions: BookDimensions): {
  width: number;
  height: number;
  spine: number;
} {
  const { pageWidth, pageHeight, boardSquare } = dimensions;
  return {
    width: pageWidth + boardSquare,
    height: pageHeight + 2 * boardSquare,
    spine: closedThickness(dimensions),
  };
}

/** Boards included. */
export function closedThickness(dimensions: BookDimensions): number {
  return dimensions.leafCount * dimensions.leafThickness + 2 * dimensions.boardThickness;
}
