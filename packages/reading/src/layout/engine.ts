import type { Book, DisplayItem, LaidOutBook, LinkItem, Page, PageImage } from '@turner/core';
import {
  createTypesetter,
  fetchImage,
  measureImages,
  PagePainter,
  type Context2D,
  type FontLoader,
  type ImageLoader,
  type LiveLayout,
  type Steps,
  withPersonalFonts,
} from '@turner/typeset';
import { fingerprint, readCachedLayout, writeCachedLayout } from './cache.ts';
import { summarize, type LayoutSummary } from './folios.ts';
import { loadFont } from './fonts.ts';
import { pageText } from './page-text.ts';
import type { EditResult, LayoutCalls, OpenRequest, PagePatch } from './protocol.ts';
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
  request: OpenRequest;
  /** Used for measuring only, once the text is being edited. */
  loadImage: ImageLoader;
  loadPicture: ImageLoader;
  /** Once the text is being edited. */
  live?: LiveLayout;
  /** The last edit asked for. Each has to find the layout as the one before it has left it. */
  editing?: Promise<unknown>;
}

/**
 * Sets and draws books, in slices of `budget` milliseconds. Drawing goes before setting, so that a book
 * stays readable while another setting of it is prepared.
 */
export class LayoutEngine implements LayoutCalls {
  readonly #slicer: Slicer;
  readonly #entries = new Map<number, Entry>();

  /** `loadPicture` is for layouts whose pictures come from the page. */
  constructor(
    budget: number,
    private readonly loadPicture: (layout: number, src: string) => ReturnType<ImageLoader>,
  ) {
    this.#slicer = new Slicer(budget);
  }

  /** Length of a slice, ms. */
  set budget(budget: number) {
    this.#slicer.budget = budget;
  }

  async open(layout: number, request: OpenRequest): Promise<LayoutSummary> {
    const abort = new AbortController();
    const loadImage: ImageLoader = request.picturesFromPage
      ? (src) => this.loadPicture(layout, src)
      : fetchImage;
    const setting = this.#set(request, loadImage, abort.signal);
    this.#entries.set(layout, { setting, abort, request, loadImage, loadPicture: loadImage });
    return summarize((await setting).book);
  }

  async rasterize(layout: number, pageIndex: number, widthPx: number): Promise<PageImage> {
    const { setting, abort } = this.#entry(layout);
    const { book, painter } = await setting;
    await painter.prepare(book, pageIndex);
    return this.#slicer.run(draw(book, painter, pageIndex, widthPx), 'now', abort.signal);
  }

  async patch(
    layout: number,
    pageIndex: number,
    widthPx: number,
    from: number,
    to: number,
  ): Promise<PagePatch> {
    const { setting, abort } = this.#entry(layout);
    const { book, painter } = await setting;
    await painter.prepare(book, pageIndex);
    const height = heightOf(book, widthPx);
    const top = Math.max(0, Math.floor(from * height));
    const bottom = Math.min(height, Math.ceil(to * height));
    const drawing = draw(book, painter, pageIndex, widthPx, { top, bottom });
    const image = await this.#slicer.run(drawing, 'now', abort.signal);
    return { image, y: top };
  }

  async edit(layout: number, text: Book, writing?: string): Promise<EditResult> {
    const entry = this.#entry(layout);
    const run = () => this.#edit(entry, text, writing);
    const editing = entry.editing ? entry.editing.then(run, run) : run();
    entry.editing = editing;
    return editing;
  }

  async #edit(entry: Entry, text: Book, writing?: string): Promise<EditResult> {
    const { setting, abort, request } = entry;
    const { book: before, painter } = await setting;
    const book = await measureImages(text, entry.loadImage);
    /** The first bold or quoted word may bring a font that nothing before it used. */
    const painterFor = (after: LaidOutBook): PagePainter | Promise<PagePainter> => {
      const known = new Set(before.fonts.map(({ key }) => key));
      if (after.fonts.every(({ key }) => known.has(key))) return painter;
      return PagePainter.forBook(after, fontsFor(request), undefined, entry.loadPicture);
    };
    if (entry.live) {
      const { layout: after, carets, changedPages } = entry.live.update(book, { writing });
      entry.setting = Promise.resolve({ book: after, painter: await painterFor(after) });
      const changed = changedPages.map((page) => {
        const band = difference(before.pages[page], after.pages[page], after.trim.height);
        return { page, carets: carets[page]!, ...(band && { band }) };
      });
      return { summary: summarize(after), changed };
    }

    const { style = {} } = request;
    // Without saying which book it is for, all faces are loaded: any may be wanted by what is yet to be written.
    const typesetter = await createTypesetter({
      loadFont: fontsFor(request),
      style,
      languages: [book.meta.language ?? 'en'],
    });
    abort.signal.throwIfAborted();
    // Pictures are asked for again with every edit, but have only to be measured once.
    const { loadImage } = entry;
    const sizes = new Map<string, Promise<{ width: number; height: number }>>();
    entry.loadImage = async (src) => {
      let size = sizes.get(src);
      if (!size) {
        size = loadImage(src).then(async (image) => {
          const bitmap = 'close' in image ? image : await createImageBitmap(image);
          const { width, height } = bitmap;
          bitmap.close();
          return { width, height };
        });
        sizes.set(src, size);
      }
      return { ...(await size), close: () => {} } as ImageBitmap;
    };
    const live = (entry.live = typesetter.edit(book));
    entry.setting = Promise.resolve({ book: live.layout, painter: await painterFor(live.layout) });
    const { pages, trim } = live.layout;
    const changed = pages.map((after, page) => {
      const band = difference(before.pages[page], after, trim.height);
      return { page, carets: live.carets[page]!, ...(band && { band }) };
    });
    return { summary: summarize(live.layout), changed };
  }

  async read(layout: number, pageIndices: number[]): Promise<string[]> {
    const { book } = await this.#entry(layout).setting;
    return pageIndices.map((index) => {
      const page = book.pages[index];
      return page ? pageText(page) : '';
    });
  }

  async links(layout: number, pageIndices: number[]): Promise<LinkItem[][]> {
    const { book } = await this.#entry(layout).setting;
    return pageIndices.map((index) =>
      (book.pages[index]?.items ?? []).filter((item) => item.type === 'link'),
    );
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

  async #set(request: OpenRequest, loadImage: ImageLoader, signal: AbortSignal): Promise<Setting> {
    const book =
      typeof request.layout === 'string'
        ? await fetchJson<LaidOutBook>(request.layout, signal)
        : (request.layout ?? (await this.#layOut(request, loadImage, signal)));
    signal.throwIfAborted();
    const painter = await PagePainter.forBook(book, fontsFor(request), undefined, loadImage);
    return { book, painter };
  }

  async #layOut(
    request: OpenRequest,
    loadImage: ImageLoader,
    signal: AbortSignal,
  ): Promise<LaidOutBook> {
    const { bookId, style = {} } = request;
    const source =
      typeof request.book === 'string'
        ? await fetchText(request.book, signal)
        : JSON.stringify(request.book);
    const typeset = async () => {
      const book = await measureImages(JSON.parse(source) as Book, loadImage);
      signal.throwIfAborted();
      return this.#typeset(book, request, signal);
    };
    if (!VERSION) return typeset();

    const print = fingerprint(source, JSON.stringify(style), VERSION);
    const key = await this.#slicer.run(print, 'soon', signal);
    const cached = await readCachedLayout(bookId, key);
    if (cached) return cached;
    const layout = await typeset();
    // A picture that could not be loaded may yet be another time; do not make its absence permanent.
    const wanted = source.match(/"type":\s*"image"/g)?.length ?? 0;
    if (wanted === 0 || wanted <= picturesIn(layout)) void writeCachedLayout(bookId, key, layout);
    return layout;
  }

  async #typeset(book: Book, request: OpenRequest, signal: AbortSignal): Promise<LaidOutBook> {
    const { style = {} } = request;
    const typesetter = await createTypesetter({ loadFont: fontsFor(request), style, book });
    return this.#slicer.run(typesetter.layoutSteps(book), 'soon', signal);
  }
}

const fontsFor = ({ font }: OpenRequest): FontLoader =>
  font ? withPersonalFonts(loadFont, [font]) : loadFont;

function picturesIn({ pages }: LaidOutBook): number {
  let count = 0;
  for (const { items } of pages) for (const { type } of items) if (type === 'image') count++;
  return count;
}

function* draw(
  book: LaidOutBook,
  painter: PagePainter,
  pageIndex: number,
  widthPx: number,
  { top, bottom } = { top: 0, bottom: heightOf(book, widthPx) },
): Steps<PageImage> {
  const width = Math.round(widthPx);
  const height = Math.max(1, bottom - top);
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
  if (top > 0) {
    // The painter places everything from the head of the page.
    const place = context.setTransform.bind(context) as (...matrix: number[]) => void;
    context.setTransform = ((a: number, b: number, c: number, d: number, e: number, f: number) =>
      place(a, b, c, d, e, f - top)) as Context2D['setTransform'];
  }
  yield* painter.drawSteps(context, book, pageIndex, width);
  // A bitmap can be sent between threads, and its memory given back as soon as it is done with.
  return 'transferToImageBitmap' in canvas ? canvas.transferToImageBitmap() : canvas;
}

const heightOf = ({ trim }: LaidOutBook, widthPx: number): number =>
  Math.round((Math.round(widthPx) * trim.height) / trim.width);

/** Enough for the tallest letters and deepest descenders of a line, as a multiple of the size of its type. */
const REACH = 1.3;

/** Where two versions of a page differ, as fractions of its height; null if nowhere. */
function difference(
  before: Page | undefined,
  after: Page | undefined,
  height: number,
): { from: number; to: number } | null {
  const old = new Map((before?.items ?? []).map((item) => [JSON.stringify(item), item]));
  let [from, to] = [Infinity, -Infinity];
  const include = (item: DisplayItem) => {
    if (item.type === 'link') return;
    if (item.type === 'path') [from, to] = [0, height];
    const [above, below] =
      'height' in item ? [2, item.height + 2] : [REACH * sizeOf(item), REACH * sizeOf(item)];
    from = Math.min(from, item.y - above);
    to = Math.max(to, item.y + below);
  };
  for (const item of after?.items ?? []) if (!old.delete(JSON.stringify(item))) include(item);
  for (const item of old.values()) include(item);
  return from < to ? { from: Math.max(0, from / height), to: Math.min(1, to / height) } : null;
}

const sizeOf = (item: DisplayItem): number => ('size' in item ? item.size : 0);

async function fetchText(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, { signal });
  if (!response.ok)
    throw new Error(`The text of the book could not be loaded (${response.status}).`);
  return response.text();
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  return JSON.parse(await fetchText(url, signal)) as T;
}
