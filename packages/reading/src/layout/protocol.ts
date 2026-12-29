import type { Book, LaidOutBook, LinkItem, PageImage } from '@turner/core';
import type { PersonalFont, StyleOverrides } from '@turner/typeset';
import type { PageCarets } from '@turner/typeset/carets';
import type { LayoutSummary } from './folios.ts';

export interface OpenRequest {
  /** Stored layouts are filed under this. */
  bookId: string;
  /** The text, or the URL of its JSON. */
  book: Book | string;
  style?: StyleOverrides | undefined;
  /** The finished layout of this text in this style, or the URL of its JSON, if there is one. */
  layout?: LaidOutBook | string | undefined;
  /** A font that `style` names and that is not bundled. */
  font?: Pick<PersonalFont, 'file' | 'data'> | undefined;
  /** Pictures come from the page's own loader rather than straight from their URLs. */
  picturesFromPage?: boolean;
}

/** A page that looks different after an edit, or on which text has other places. */
export interface ChangedPage {
  page: number;
  carets: PageCarets;
  /** Where it looks different, as fractions of its height; missing if it looks the same. */
  band?: { from: number; to: number };
}

export interface EditResult {
  summary: LayoutSummary;
  /** In order. After the first edit of a layout, every page is among them. */
  changed: ChangedPage[];
}

/** A strip of a page. `y` is the row of the page's picture at which it begins. */
export interface PagePatch {
  image: PageImage;
  y: number;
}

/**
 * What a layout engine does, on whichever thread. It may hold several layouts, told apart by number:
 * one being read, and one being set in another size of type.
 */
export interface LayoutCalls {
  open(layout: number, request: OpenRequest): Promise<LayoutSummary>;
  /**
   * The first pages of a long book, which can be drawn and read long before `open` has finished. They are numbered as in
   * the whole; `pageCount` is how many there are. Null if there are none before that.
   */
  opening(layout: number): Promise<LayoutSummary | null>;
  /** Waits for `open` to finish, unless the page is one of the opening. */
  rasterize(layout: number, pageIndex: number, widthPx: number): Promise<PageImage>;
  /** Loads what setting any text in this style takes, so that the first one need not wait for it. */
  warmUp(request: Pick<OpenRequest, 'style' | 'font'>): Promise<void>;
  /** Gets ready for the first `edit`, which takes as long as `open` did, in the time that other work leaves. */
  prepareEdit(layout: number, book: Book): Promise<void>;
  /** Draws only what lies between two fractions of the page's height. */
  patch(
    layout: number,
    pageIndex: number,
    widthPx: number,
    from: number,
    to: number,
  ): Promise<PagePatch>;
  /**
   * Puts a changed text in place of the one that was opened, and sets again what that affects. `writing` is the block
   * with the caret, whose surroundings are then kept as still as can be.
   */
  edit(layout: number, book: Book, writing?: string): Promise<EditResult>;
  /** The words on each page, for assistive technology. */
  read(layout: number, pageIndices: number[]): Promise<string[]>;
  /** The parts of each page that lead somewhere. */
  links(layout: number, pageIndices: number[]): Promise<LinkItem[][]>;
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

/** A picture that the page has to fetch for the worker, which answers with a `PictureReply`. */
export interface PictureRequest {
  picture: number;
  layout: number;
  src: string;
}

export interface PictureReply {
  picture: number;
  image: Blob | ImageBitmap | null;
}

/**
 * Id of the message a worker sends unasked once it can hear, or once it knows it never will. Its modules
 * await WebAssembly as they load, and anything posted before they finish may be lost.
 */
export const LISTENING = 0;
