import { CM_PER_POINT, type BookDimensions } from '@turner/core';
import { coilOf, isNotebook } from '@turner/cover/notebook-size';
import type { ReadingText } from './source.ts';
import { resolveStyle, type StyleOverrides } from '@turner/typeset/style';

/** Used for a text that does not say how long its book is, true only after layout. */
export const TYPICAL_PAGE_COUNT = 320;

/** Least distance from the holes for the coil to the text, cm. */
const CLEAR_OF_HOLES = 0.55;

type Physical = Pick<ReadingText, 'style' | 'pages' | 'binding'>;

/** Longer books are printed on thinner paper, or a novel in the largest type would be a cube. */
const thinness = (pageCount: number) => Math.min(1, (480 / pageCount) ** 0.55);

/**
 * The physical book: as its shelf has it, or else the style's page on a bulky antique wove such as
 * novels of the 1920s used. `asDesigned` is false for a text in type of the reader's own choosing, which
 * makes a book thicker or thinner than the one on the shelf.
 */
export function bookDimensions(
  text: Physical,
  pageCount = text.pages,
  asDesigned = true,
): BookDimensions {
  const leafCount = Math.ceil((pageCount ?? TYPICAL_PAGE_COUNT) / 2);
  if (text.binding) {
    if (asDesigned) return text.binding(pageCount && leafCount);
    const shelved = text.binding();
    const thinner = thinness(2 * leafCount) / thinness(2 * shelved.leafCount);
    return { ...shelved, leafCount, leafThickness: shelved.leafThickness * thinner };
  }
  const { trim } = resolveStyle(text.style);
  return {
    pageWidth: trim.width * CM_PER_POINT,
    pageHeight: trim.height * CM_PER_POINT,
    leafCount,
    leafThickness: 0.0125 * thinness(2 * leafCount),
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

function besideCoil(dimensions: BookDimensions): number {
  const { inset, hole } = coilOf(dimensions);
  return (inset + hole.width / 2 + CLEAR_OF_HOLES) / CM_PER_POINT;
}

/**
 * The style of a text on the pages of its binding. Where these are not the size the style was made for,
 * margins go with the page and type goes halfway: small books have smaller type, but not in proportion.
 */
export function styleOf(text: Physical, choices?: StyleOverrides): StyleOverrides | undefined {
  const own = choices ? { ...text.style, ...choices } : text.style;
  if (!text.binding) return own;
  const dimensions = text.binding();
  const { pageWidth, pageHeight } = dimensions;
  const style = resolveStyle(own);
  const wide = pageWidth / CM_PER_POINT / style.trim.width;
  const high = pageHeight / CM_PER_POINT / style.trim.height;
  const notebook = isNotebook(dimensions);
  if (!notebook && Math.abs(wide - 1) < 0.005 && Math.abs(high - 1) < 0.005) return own;
  const height = style.trim.height * high;
  const { inner, outer, top, bottom } = style.margins;
  const margins = {
    inner: Math.max(inner * wide, notebook ? besideCoil(dimensions) : 0),
    outer: outer * wide,
    top: top * high,
    bottom: bottom * high,
  };
  // The typesetter makes no page of fewer than twelve lines.
  const depth = height - margins.top - margins.bottom;
  const type = Math.min(
    Math.min(1.25, Math.max(0.75, Math.sqrt(wide))),
    depth / (11.5 * style.leading + 0.7 * style.fontSize),
  );
  return {
    ...own,
    trim: { width: style.trim.width * wide, height },
    margins,
    fontSize: style.fontSize * type,
    leading: style.leading * type,
    headSize: style.headSize === null ? null : style.headSize * type,
    chapterSink: Math.max(2, Math.round((style.chapterSink * high) / type)),
  };
}
