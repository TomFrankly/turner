import { CM_PER_POINT, type BookDimensions } from '@turner/core';
import type { ReadingText } from './source.ts';
import { resolveStyle, type StyleOverrides } from '@turner/typeset/style';

/** Used for a text that does not say how long its book is, true only after layout. */
export const TYPICAL_PAGE_COUNT = 320;

type Physical = Pick<ReadingText, 'style' | 'pages' | 'binding'>;

/**
 * The physical book: as its shelf has it, or else the style's page on a bulky antique wove such as
 * novels of the 1920s used.
 */
export function bookDimensions(text: Physical, pageCount = text.pages): BookDimensions {
  if (text.binding) return text.binding(pageCount && Math.ceil(pageCount / 2));
  const { trim } = resolveStyle(text.style);
  return {
    pageWidth: trim.width * CM_PER_POINT,
    pageHeight: trim.height * CM_PER_POINT,
    leafCount: Math.ceil((pageCount ?? TYPICAL_PAGE_COUNT) / 2),
    leafThickness: 0.0125,
    boardThickness: 0.28,
    boardSquare: 0.32,
  };
}

export interface JacketSize {
  width: number;
  height: number;
  spine: number;
}

/** Size of the panels of a jacket for these boards, cm. */
export function jacketSize(dimensions: BookDimensions): JacketSize {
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

/**
 * The style of a text on the pages of its binding. Where these are not the size the style was made for,
 * margins go with the page and type goes halfway: small books have smaller type, but not in proportion.
 */
export function styleOf(text: Physical): StyleOverrides | undefined {
  if (!text.binding) return text.style;
  const { pageWidth, pageHeight } = text.binding();
  const style = resolveStyle(text.style);
  const wide = pageWidth / CM_PER_POINT / style.trim.width;
  const high = pageHeight / CM_PER_POINT / style.trim.height;
  if (Math.abs(wide - 1) < 0.005 && Math.abs(high - 1) < 0.005) return text.style;
  const type = Math.min(1.25, Math.max(0.75, Math.sqrt(wide)));
  const { inner, outer, top, bottom } = style.margins;
  return {
    ...text.style,
    trim: { width: style.trim.width * wide, height: style.trim.height * high },
    margins: { inner: inner * wide, outer: outer * wide, top: top * high, bottom: bottom * high },
    fontSize: style.fontSize * type,
    leading: style.leading * type,
    chapterSink: Math.round((style.chapterSink * high) / type),
  };
}
