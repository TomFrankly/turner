import type { Book, LaidOutBook, PageImage } from '@turner/core';
import type { StyleOverrides } from '@turner/typeset';
import type { LayoutSummary } from './folios.ts';

export interface OpenRequest {
  /** Stored layouts are filed under this. */
  bookId: string;
  /** The text, or the URL of its JSON. */
  book: Book | string;
  style?: StyleOverrides | undefined;
  /** The finished layout of this text in this style, or the URL of its JSON, if there is one. */
  layout?: LaidOutBook | string | undefined;
}

/** A place in the text, whatever page it falls on. */
export interface TextPlace {
  sectionId: string;
  /** Share of the section that comes before it. */
  offset: number;
}

/**
 * What a layout engine does, on whichever thread. It may hold several layouts, told apart by number:
 * one being read, and one being set in another size of type.
 */
export interface LayoutCalls {
  open(layout: number, request: OpenRequest): Promise<LayoutSummary>;
  /** Waits for `open` to finish. */
  rasterize(layout: number, pageIndex: number, widthPx: number): Promise<PageImage>;
  /** The words on each page, for assistive technology. */
  read(layout: number, pageIndices: number[]): Promise<string[]>;
  /** Where in the text a page begins, and the page on which that is in another layout. */
  placeOf(layout: number, pageIndex: number): Promise<TextPlace | undefined>;
  pageOf(layout: number, place: TextPlace): Promise<number>;
  close(layout: number): Promise<void>;
}

export type Method = keyof LayoutCalls;

/** A call to the layout worker, answered by a `Reply` with the same id. */
export interface Request {
  id: number;
  method: Method;
  args: unknown[];
}

export type Reply = { id: number; result: unknown } | { id: number; error: string };

/**
 * Id of the message a worker sends unasked once it can hear, or once it knows it never will. Its modules
 * await WebAssembly as they load, and anything posted before they finish may be lost.
 */
export const LISTENING = 0;
