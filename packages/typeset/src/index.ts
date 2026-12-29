import type { Book, LaidOutBook } from '@turner/core';
import { PagePainter, type Context2D } from './raster.ts';
import type { Steps } from './steps.ts';
import type { LiveLayout } from './live.ts';
import { BookTypesetter, type TypesetterOptions } from './typesetter.ts';

export interface Typesetter {
  layout(book: Book): LaidOutBook;
  /** The same layout in steps, for callers that share a thread with an animation. */
  layoutSteps(book: Book): Steps<LaidOutBook>;
  /** The first pages of a long book as they will be in that, but for numbers in the contents; null for other books. */
  openingSteps(book: Book): Steps<LaidOutBook | null>;
  /** The same layout, to be set again after every change, with the places where a caret can stand. */
  edit(book: Book): LiveLayout;
  editSteps(book: Book): Steps<LiveLayout>;
  /** Draws one page, `widthPx` wide, at the origin of the context. */
  drawPage(ctx: Context2D, book: LaidOutBook, pageIndex: number, widthPx: number): void;
}

/** Loads fonts and hyphenation patterns; everything after that is synchronous. */
export async function createTypesetter(options: TypesetterOptions): Promise<Typesetter> {
  const typesetter = await BookTypesetter.create(options);
  let painter: PagePainter | undefined;
  return {
    layout: (book) => typesetter.layout(book),
    layoutSteps: (book) => typesetter.layoutSteps(book),
    openingSteps: (book) => typesetter.openingSteps(book),
    edit: (book) => typesetter.edit(book),
    editSteps: (book) => typesetter.editSteps(book),
    drawPage(ctx, book, pageIndex, widthPx) {
      painter ??= new PagePainter(typesetter.faces());
      painter.draw(ctx, book, pageIndex, widthPx);
    },
  };
}

export { caretAt, moveCaret, positionAt, rangeRects } from './carets.ts';
export type {
  BlockBox,
  CaretLine,
  CaretMove,
  CaretPlace,
  PageCarets,
  TextPosition,
  TextRect,
} from './carets.ts';
export type { LayoutChange, LiveLayout, UpdateOptions } from './live.ts';
export { CONTEXT, createPageRasterizer, PagePainter, REACH } from './raster.ts';
export type { Context2D, PageRasterizerOptions } from './raster.ts';
export { defaultInk, type PageInk } from './ink.ts';
export type { Paper, Ruling, TypesetBook } from './paper.ts';
export { finish, type Steps } from './steps.ts';
export { fetchImage, measureImages, type ImageLoader } from './images.ts';
export { anchorOfPage, pageOfAnchor } from './places.ts';
export {
  defaultReadingSize,
  readingSizes,
  readingStyle,
  typefaces,
  type ReadingChoices,
  type TypefaceId,
} from './reading.ts';
export { FontFileError, readPersonalFont, withPersonalFonts } from './personal.ts';
export type { PersonalFont } from './personal.ts';
export type { MeasureText, SystemFont } from './fallback.ts';
export { defaultStyle, resolveStyle } from './style.ts';
export type { BookStyle, FaceSpec, RunningHead, StyleOverrides, TypeFamily } from './style.ts';
export type { FontLoader, TypesetFontRef } from './fonts.ts';
export type { TypesetterOptions } from './typesetter.ts';
export { createTypesetWorker } from './worker-client.ts';
export type { TypesetWorker, TypesetWorkerOptions } from './worker-client.ts';
