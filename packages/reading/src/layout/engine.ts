import type { Book, DisplayItem, LaidOutBook, LinkItem, Page, PageImage } from '@turner/core';
import {
  CONTEXT,
  createTypesetter,
  fetchImage,
  measureImages,
  PagePainter,
  type Context2D,
  type FontLoader,
  type ImageLoader,
  type LiveLayout,
  REACH,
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
  /** What there is to read until then, or null once there will be nothing. */
  opening: Promise<Setting | null>;
  /** Until all has been set. */
  early?: Setting | undefined;
  abort: AbortController;
  request: OpenRequest;
  /** Used for measuring only, once the text is being edited. */
  loadImage: ImageLoader;
  loadPicture: ImageLoader;
  /** Once the text is being edited, or about to be. */
  live?: LiveLayout;
  isEdited?: boolean;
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
    let onOpening!: (opening: Setting | null) => void;
    const opening = new Promise<Setting | null>((resolve) => (onOpening = resolve));
    const setting = this.#set(request, loadImage, abort.signal, onOpening);
    const entry: Entry = {
      setting,
      opening,
      abort,
      request,
      loadImage,
      loadPicture: loadImage,
    };
    this.#entries.set(layout, entry);
    void opening.then((early) => early && (entry.early = early));
    try {
      return summarize((await setting).book);
    } finally {
      onOpening(null);
      entry.early = undefined;
    }
  }

  async opening(layout: number): Promise<LayoutSummary | null> {
    const opening = await this.#entry(layout).opening;
    return opening && summarize(opening.book);
  }

  async rasterize(layout: number, pageIndex: number, widthPx: number): Promise<PageImage> {
    const entry = this.#entry(layout);
    const { book, painter } = await this.#settingWith(entry, [pageIndex]);
    const { abort } = entry;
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
    // Asked for by someone who is writing, and done in less than a frame.
    const image = await this.#slicer.run(drawing, 'at once', abort.signal);
    return { image, y: top };
  }

  async edit(layout: number, text: Book, writing?: string): Promise<EditResult> {
    const entry = this.#entry(layout);
    const run = () => this.#edit(entry, text, writing);
    // Somebody is waiting for what has not been prepared, or not all of it.
    if (!entry.live) this.#slicer.hurried = true;
    const editing = entry.editing ? entry.editing.then(run, run) : run();
    entry.editing = editing;
    return editing;
  }

  async prepareEdit(layout: number, text: Book): Promise<void> {
    const entry = this.#entry(layout);
    if (entry.editing) return;
    const { setting, loadImage } = entry;
    entry.editing = setting
      .then(() => measureImages(text, loadImage))
      .then((book) => this.#begin(entry, book));
    await entry.editing;
  }

  async warmUp(request: Pick<OpenRequest, 'style' | 'font'>): Promise<void> {
    const { style = {} } = request;
    const typesetter = await createTypesetter({ loadFont: fontsFor(request), style, book: SAMPLE });
    await this.#slicer.run(typesetter.layoutSteps(SAMPLE), 'soon');
  }

  async #edit(entry: Entry, text: Book, writing?: string): Promise<EditResult> {
    const { setting, request } = entry;
    const { book: before, painter } = await setting;
    const book = await measureImages(text, entry.loadImage);
    /** The first bold or quoted word may bring a font that nothing before it used. */
    const painterFor = (after: LaidOutBook): PagePainter | Promise<PagePainter> => {
      const known = new Set(before.fonts.map(({ key }) => key));
      if (after.fonts.every(({ key }) => known.has(key))) return painter;
      return PagePainter.forBook(after, fontsFor(request), undefined, entry.loadPicture);
    };
    if (entry.live && entry.isEdited) {
      const { layout: after, carets, changedPages } = entry.live.update(book, { writing });
      entry.setting = Promise.resolve({ book: after, painter: await painterFor(after) });
      const changed = changedPages.map((page) => {
        const band = difference(before.pages[page], after.pages[page], after.trim.height);
        return { page, carets: carets[page]!, ...(band && { band }) };
      });
      return { summary: summarize(after), changed };
    }

    const isPrepared = entry.live !== undefined;
    const live = entry.live ?? (await this.#begin(entry, book));
    if (isPrepared) live.update(book);
    entry.isEdited = true;
    entry.setting = Promise.resolve({ book: live.layout, painter: await painterFor(live.layout) });
    const { pages, trim } = live.layout;
    const changed = pages.map((after, page) => {
      const band = difference(before.pages[page], after, trim.height);
      return { page, carets: live.carets[page]!, ...(band && { band }) };
    });
    return { summary: summarize(live.layout), changed };
  }

  /** Sets a text as one that is to be edited. */
  async #begin(entry: Entry, book: Book): Promise<LiveLayout> {
    const { abort, request } = entry;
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
    try {
      const steps = this.#slicer.run(typesetter.editSteps(book), 'soon', abort.signal);
      return (entry.live = await steps);
    } finally {
      this.#slicer.hurried = false;
    }
  }

  async read(layout: number, pageIndices: number[]): Promise<string[]> {
    const { book } = await this.#settingWith(this.#entry(layout), pageIndices);
    return pageIndices.map((index) => {
      const page = book.pages[index];
      return page ? pageText(page) : '';
    });
  }

  async links(layout: number, pageIndices: number[]): Promise<LinkItem[][]> {
    const { book } = await this.#settingWith(this.#entry(layout), pageIndices);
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

  /** That of the opening if these pages are in it, for as long as there is no other. */
  async #settingWith(entry: Entry, pages: number[]): Promise<Setting> {
    // Asked for before there is any, they are not to wait for the whole.
    await entry.opening;
    const { early, setting } = entry;
    return early && pages.every((page) => page < early.book.pages.length) ? early : setting;
  }

  #entry(layout: number): Entry {
    const entry = this.#entries.get(layout);
    if (!entry) throw new DOMException('This layout has been closed.', 'AbortError');
    return entry;
  }

  async #set(
    request: OpenRequest,
    loadImage: ImageLoader,
    signal: AbortSignal,
    onOpening: (opening: Setting) => void,
  ): Promise<Setting> {
    const settingOf = async (book: LaidOutBook): Promise<Setting> => ({
      book,
      painter: await PagePainter.forBook(book, fontsFor(request), undefined, loadImage),
    });
    const onFirst = (book: LaidOutBook) => settingOf(book).then(onOpening, () => {});
    const book =
      typeof request.layout === 'string'
        ? await fetchJson<LaidOutBook>(request.layout, signal)
        : (request.layout ?? (await this.#layOut(request, loadImage, signal, onFirst)));
    signal.throwIfAborted();
    return settingOf(book);
  }

  async #layOut(
    request: OpenRequest,
    loadImage: ImageLoader,
    signal: AbortSignal,
    onOpening: (book: LaidOutBook) => void,
  ): Promise<LaidOutBook> {
    const { bookId, style = {} } = request;
    const source =
      typeof request.book === 'string'
        ? await fetchText(request.book, signal)
        : JSON.stringify(request.book);
    const typeset = async () => {
      const book = await measureImages(JSON.parse(source) as Book, loadImage);
      signal.throwIfAborted();
      return this.#typeset(book, request, signal, onOpening);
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

  async #typeset(
    book: Book,
    request: OpenRequest,
    signal: AbortSignal,
    onOpening: (book: LaidOutBook) => void,
  ): Promise<LaidOutBook> {
    const { style = {} } = request;
    const typesetter = await createTypesetter({ loadFont: fontsFor(request), style, book });
    const opening = await this.#slicer.run(typesetter.openingSteps(book), 'soon', signal);
    if (opening) onOpening(opening);
    return this.#slicer.run(typesetter.layoutSteps(book), 'soon', signal);
  }
}

/** A text with which the typesetter is tried out. */
const SAMPLE: Book = {
  meta: { title: 'Turner', author: '', language: 'en' },
  sections: [
    {
      id: 'sample',
      kind: 'chapter',
      blocks: [
        { type: 'paragraph', inlines: [{ text: 'A page has two sides, and a book many pages.' }] },
      ],
    },
  ],
};

const fontsFor = ({ font }: Pick<OpenRequest, 'font'>): FontLoader =>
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
  const context = canvas.getContext('2d', CONTEXT) as Context2D | null;
  if (!context) throw new Error('The browser offers no canvas to draw pages on.');
  yield* painter.drawSteps(context, book, pageIndex, width, { top, bottom: top + height });
  // A bitmap can be sent between threads, and its memory given back as soon as it is done with.
  return 'transferToImageBitmap' in canvas ? canvas.transferToImageBitmap() : canvas;
}

const heightOf = ({ trim }: LaidOutBook, widthPx: number): number =>
  Math.round((Math.round(widthPx) * trim.height) / trim.width);

/** Where two versions of a page differ, as fractions of its height; null if nowhere. */
export function difference(
  before: Page | undefined,
  after: Page | undefined,
  height: number,
): { from: number; to: number } | null {
  const [old, now] = [before?.items ?? [], after?.items ?? []];
  if (old === now) return null;
  // Items come in the order of the text, and an edit is in one place: all but a stretch of them stay as they are.
  let start = 0;
  let [oldEnd, nowEnd] = [old.length, now.length];
  while (start < oldEnd && start < nowEnd && isSame(old[start]!, now[start]!)) start++;
  while (oldEnd > start && nowEnd > start && isSame(old[oldEnd - 1]!, now[nowEnd - 1]!)) {
    oldEnd--;
    nowEnd--;
  }
  let [from, to] = [Infinity, -Infinity];
  for (const item of [...old.slice(start, oldEnd), ...now.slice(start, nowEnd)]) {
    if (item.type === 'link') continue;
    const [above, below] = reachOf(item) ?? [height, height];
    from = Math.min(from, item.y - above);
    to = Math.max(to, item.y + below);
  }
  return from < to ? { from: Math.max(0, from / height), to: Math.min(1, to / height) } : null;
}

function isSame(a: DisplayItem, b: DisplayItem): boolean {
  if (a === b) return true;
  if (a.type !== 'glyphs' || b.type !== 'glyphs')
    return a.type === b.type && JSON.stringify(a) === JSON.stringify(b);
  return (
    a.y === b.y &&
    a.font === b.font &&
    a.size === b.size &&
    a.color === b.color &&
    a.scaleX === b.scaleX &&
    areEqual(a.xs, b.xs) &&
    areEqual(a.glyphs, b.glyphs) &&
    areEqual(a.dys ?? [], b.dys ?? [])
  );
}

const areEqual = (a: number[], b: number[]): boolean =>
  a === b || (a.length === b.length && a.every((n, i) => n === b[i]));

/** How far an item reaches above and below its `y`, or a little more; undefined if that cannot be told. */
function reachOf(item: DisplayItem): [above: number, below: number] | undefined {
  if (item.type !== 'path')
    return 'height' in item ? [2, item.height + 2] : [REACH * item.size, REACH * item.size];
  // With these commands all numbers are pairs of coordinates, and curves stay within their control points.
  if (/[^MLCQZ\d\s,.e-]/.test(item.d)) return undefined;
  const numbers = (item.d.match(/-?(\d+\.?\d*|\.\d+)(e-?\d+)?/g) ?? []).map(Number);
  const ys = numbers.filter((_, i) => i % 2 === 1);
  if (ys.length === 0) return undefined;
  return [2 - Math.min(...ys) * item.scale, 2 + Math.max(...ys) * item.scale];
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
