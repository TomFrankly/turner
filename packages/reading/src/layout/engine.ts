import type { Book, LaidOutBook, PageImage } from '@turner/core';
import {
  createTypesetter,
  PagePainter,
  type Context2D,
  type Steps,
  type StyleOverrides,
} from '@turner/typeset';
import { fingerprint, readCachedLayout, writeCachedLayout } from './cache.ts';
import { summarize, type LayoutSummary } from './folios.ts';
import { loadFont } from './fonts.ts';
import { pageText } from './page-text.ts';
import type { LayoutCalls, OpenRequest, TextPlace } from './protocol.ts';
import { Slicer } from './slicer.ts';

/**
 * Hash of the typesetter's source, injected at build time: a change to it invalidates stored layouts.
 * Without one they cannot be trusted, and are not stored.
 */
declare const __TYPESETTER_VERSION__: string | undefined;
const VERSION = typeof __TYPESETTER_VERSION__ === 'undefined' ? undefined : __TYPESETTER_VERSION__;

interface Setting {
  book: LaidOutBook;
  painter: PagePainter;
}

interface Entry {
  setting: Promise<Setting>;
  abort: AbortController;
}

/**
 * Sets and draws books, in slices of `budget` milliseconds. Drawing goes before setting, so that a book
 * stays readable while another setting of it is prepared.
 */
export class LayoutEngine implements LayoutCalls {
  readonly #slicer: Slicer;
  readonly #entries = new Map<number, Entry>();

  constructor(budget: number) {
    this.#slicer = new Slicer(budget);
  }

  async open(layout: number, request: OpenRequest): Promise<LayoutSummary> {
    const abort = new AbortController();
    const setting = this.#set(request, abort.signal);
    this.#entries.set(layout, { setting, abort });
    return summarize((await setting).book);
  }

  async rasterize(layout: number, pageIndex: number, widthPx: number): Promise<PageImage> {
    const { setting, abort } = this.#entry(layout);
    const { book, painter } = await setting;
    return this.#slicer.run(draw(book, painter, pageIndex, widthPx), 'now', abort.signal);
  }

  async read(layout: number, pageIndices: number[]): Promise<string[]> {
    const { book } = await this.#entry(layout).setting;
    return pageIndices.map((index) => {
      const page = book.pages[index];
      return page ? pageText(page) : '';
    });
  }

  async placeOf(layout: number, pageIndex: number): Promise<TextPlace | undefined> {
    const { book } = await this.#entry(layout).setting;
    const sectionId = book.pages[pageIndex]?.sectionId;
    if (!sectionId) return undefined;
    const pages = book.pages.filter((page) => page.sectionId === sectionId);
    return { sectionId, offset: (pageIndex - pages[0]!.index) / pages.length };
  }

  async pageOf(layout: number, { sectionId, offset }: TextPlace): Promise<number> {
    const { book } = await this.#entry(layout).setting;
    const pages = book.pages.filter((page) => page.sectionId === sectionId);
    return pages[Math.floor(offset * pages.length)]?.index ?? 0;
  }

  async close(layout: number): Promise<void> {
    this.#entries.get(layout)?.abort.abort();
    this.#entries.delete(layout);
  }

  dispose(): void {
    for (const { abort } of this.#entries.values()) abort.abort();
    this.#entries.clear();
  }

  #entry(layout: number): Entry {
    const entry = this.#entries.get(layout);
    if (!entry) throw new DOMException('This layout has been closed.', 'AbortError');
    return entry;
  }

  async #set(request: OpenRequest, signal: AbortSignal): Promise<Setting> {
    const book =
      typeof request.layout === 'string'
        ? await fetchJson<LaidOutBook>(request.layout, signal)
        : (request.layout ?? (await this.#layOut(request, signal)));
    signal.throwIfAborted();
    return { book, painter: await PagePainter.forBook(book, loadFont) };
  }

  async #layOut(request: OpenRequest, signal: AbortSignal): Promise<LaidOutBook> {
    const { bookId, style = {} } = request;
    const source =
      typeof request.book === 'string'
        ? await fetchText(request.book, signal)
        : JSON.stringify(request.book);
    if (!VERSION) return this.#typeset(source, style, signal);

    const print = fingerprint(source, JSON.stringify(style), VERSION);
    const key = await this.#slicer.run(print, 'soon', signal);
    const cached = await readCachedLayout(bookId, key);
    if (cached) return cached;
    const layout = await this.#typeset(source, style, signal);
    void writeCachedLayout(bookId, key, layout);
    return layout;
  }

  async #typeset(source: string, style: StyleOverrides, signal: AbortSignal): Promise<LaidOutBook> {
    const book = JSON.parse(source) as Book;
    const typesetter = await createTypesetter({ loadFont, style, languages: [book.meta.language] });
    return this.#slicer.run(typesetter.layoutSteps(book), 'soon', signal);
  }
}

function* draw(
  book: LaidOutBook,
  painter: PagePainter,
  pageIndex: number,
  widthPx: number,
): Steps<PageImage> {
  const width = Math.round(widthPx);
  const height = Math.round((width * book.trim.height) / book.trim.width);
  let canvas: OffscreenCanvas | HTMLCanvasElement;
  if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(width, height);
  else {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
  }
  // Pages are uploaded as textures and never read back.
  const context = canvas.getContext('2d', { alpha: false }) as Context2D | null;
  if (!context) throw new Error('The browser offers no canvas to draw pages on.');
  yield* painter.drawSteps(context, book, pageIndex, width);
  // A bitmap can be sent between threads, and its memory given back as soon as it is done with.
  return 'transferToImageBitmap' in canvas ? canvas.transferToImageBitmap() : canvas;
}

async function fetchText(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { signal });
  if (!response.ok)
    throw new Error(`The text of the book could not be loaded (${response.status}).`);
  return response.text();
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  return JSON.parse(await fetchText(url, signal)) as T;
}
