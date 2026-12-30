import type {
  DisplayItem,
  ImageItem,
  LaidOutBook,
  PageImage,
  PageRasterizer,
  SystemTextItem,
} from '@turner/core';
import { defaultInk, type PageInk } from './ink.ts';
import { isRuled, type Ruling, type TypesetBook } from './paper.ts';
import { cssFont } from './fallback.ts';
import { fetchImage, type ImageLoader } from './images.ts';
import { finish, type Steps } from './steps.ts';
import { loadFaces, type Face, type FontLoader, type TypesetFontRef } from './fonts.ts';

export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * For drawing pages on. They are sent to the graphics card as textures, a strip at a time: from a canvas that is there
 * already each strip would first have to be read back.
 */
export const CONTEXT: CanvasRenderingContext2DSettings = {
  alpha: false,
  willReadFrequently: true,
};

/** Decoded pictures kept at hand: those of a few spreads. */
const MAX_IMAGES = 12;

/**
 * A printed line: how thick, in points, and how much of its colour is there. It fades toward its edges, for it is hardly
 * a pixel thick on a screen, and one with sharp edges would come and go as it runs from one row of pixels into the next.
 */
const LINE = [
  [1.3, 0.3],
  [0.9, 0.5],
  [0.5, 1],
] as const;
/** So much wider is a dot. */
const DOT = 0.9;

/** Draws laid-out pages. Outlines are converted to `Path2D` once and shared by all pages. */
export class PagePainter {
  readonly #faces: ReadonlyMap<string, Face>;
  readonly #glyphs = new Map<string, Map<number, Path2D | null>>();
  readonly #paths = new Map<string, Path2D>();
  /** Colours that were asked for go before those of the book. */
  readonly #asked: Partial<PageInk>;
  #ink: PageInk = defaultInk;
  readonly #loadImage: ImageLoader;
  /** By source; `null` once loading has failed. */
  readonly #images = new Map<string, Promise<ImageBitmap | null>>();
  readonly #decoded = new Map<string, ImageBitmap | null>();

  constructor(
    faces: ReadonlyMap<string, Face>,
    ink: Partial<PageInk> = {},
    loadImage: ImageLoader = fetchImage,
  ) {
    this.#loadImage = loadImage;
    this.#faces = faces;
    this.#asked = ink;
  }

  /** Outlines for the fonts a book uses, which is all that drawing it takes. */
  static async forBook(
    book: LaidOutBook,
    loadFont: FontLoader,
    ink?: Partial<PageInk>,
    loadImage?: ImageLoader,
  ): Promise<PagePainter> {
    const refs = book.fonts as TypesetFontRef[];
    return new PagePainter(await loadFaces(refs, loadFont, book.meta.language), ink, loadImage);
  }

  #glyph(font: string, glyph: number): Path2D | null {
    let cache = this.#glyphs.get(font);
    if (!cache) this.#glyphs.set(font, (cache = new Map()));
    let path = cache.get(glyph);
    if (path === undefined) {
      const face = this.#faces.get(font);
      if (!face) throw new Error(`The layout uses a font that is not loaded: "${font}"`);
      const outline = face.outline(glyph);
      cache.set(glyph, (path = outline ? new Path2D(outline) : null));
    }
    return path;
  }

  /**
   * Loads and decodes the pictures on a page. Await it before drawing; a page drawn without shows a
   * blank frame in place of each. Never rejects.
   */
  async prepare(book: LaidOutBook, pageIndex: number): Promise<void> {
    const wanted = new Set<string>();
    for (const item of book.pages[pageIndex]?.items ?? []) {
      if (item.type === 'image') wanted.add(item.src);
    }
    await Promise.all(
      Array.from(wanted, async (src) => {
        let image = this.#images.get(src);
        // Moving it to the end keeps it longest.
        this.#images.delete(src);
        image ??= this.#loadImage(src)
          .then((data) => ('close' in data ? data : createImageBitmap(data)))
          .catch(() => null);
        this.#images.set(src, image);
        this.#decoded.set(src, await image);
      }),
    );
    for (const src of this.#images.keys()) {
      if (this.#images.size <= MAX_IMAGES) break;
      if (wanted.has(src)) continue;
      // Not closed: another page may be in the middle of drawing it.
      this.#images.delete(src);
      this.#decoded.delete(src);
    }
  }

  #picture(ctx: Context2D, item: ImageItem, k: number, rows: number): void {
    const { x, y, width, height } = item;
    ctx.setTransform(k, 0, 0, k, 0, -rows);
    const image = this.#decoded.get(item.src);
    if (!image) return this.#absence(ctx, item, k, rows);
    // Ink on paper can only darken it. The picture keeps its proportions within the box.
    const scale = Math.min(width / image.width, height / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    // Pasted in over the lines of the paper, but the paper's colour comes through.
    ctx.fillStyle = this.#ink.paper;
    ctx.fillRect(x + (width - w) / 2, y + (height - h) / 2, w, h);
    ctx.globalCompositeOperation = 'multiply';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** In place of a picture that is gone: what it showed, if the book says, on a faint wash. */
  #absence(ctx: Context2D, { x, y, width, height, alt }: ImageItem, k: number, rows: number): void {
    ctx.fillStyle = this.#ink.muted;
    ctx.globalAlpha = 0.09;
    ctx.fillRect(x, y, width, height);
    ctx.globalAlpha = 1;
    const size = 9.5;
    ctx.setTransform(1, 0, 0, 1, x * k, y * k - rows);
    ctx.font = cssFont({ family: 'serif', italic: true }, size * k);
    ctx.textBaseline = 'middle';
    const room = (width - 2 * size) * k;
    const most = Math.max(0, Math.floor(height / (1.35 * size)) - 1);
    const lines: string[] = [];
    for (const word of (alt ?? '').split(/\s+/)) {
      const longer = lines.length > 0 ? `${lines.at(-1)} ${word}` : word;
      if (lines.length > 0 && ctx.measureText(longer).width <= room) {
        lines[lines.length - 1] = longer;
      } else lines.push(word);
    }
    if (lines.length > most) {
      lines.length = most;
      if (most > 0) lines[most - 1] += ' …';
    }
    lines.forEach((line, i) => {
      const indent = Math.max(0, width * k - ctx.measureText(line).width) / 2;
      const middle = height / 2 + (i - (lines.length - 1) / 2) * 1.35 * size;
      ctx.fillText(line, indent, middle * k, width * k);
    });
  }

  #systemText(ctx: Context2D, item: SystemTextItem, k: number, rows: number): void {
    const text = item.text.replace(/\s+$/, '').replace(/\u00ad$/, '-');
    // At full size rather than under a scale, so that hinting suits the pixels.
    ctx.setTransform(1, 0, 0, 1, item.x * k, item.y * k - rows);
    ctx.font = cssFont(item, item.size * k);
    ctx.textBaseline = 'alphabetic';
    const width = ctx.measureText(text).width;
    const room = item.width * k;
    if (width > room * 1.01) ctx.transform(room / width, 0, 0, 1, 0, 0);
    ctx.fillText(text, Math.max(0, (room - width) / 2), 0);
  }

  /** From edge to edge, as paper is ruled before it is cut. */
  #rule(
    ctx: Context2D,
    { kind, first, spacing }: Ruling,
    book: LaidOutBook,
    k: number,
    rows: number,
  ): void {
    const { width, height } = book.trim;
    ctx.setTransform(k, 0, 0, k, 0, -rows);
    ctx.fillStyle = this.#ink.ruling;
    // The head and foot of the page are left free.
    const last = Math.floor((height - 0.9 * spacing - first) / spacing);
    for (let line = kind === 'dotted' ? -1 : 0; line <= last; line++) {
      const y = first + line * spacing;
      if (kind === 'ruled')
        for (const [thickness, share] of LINE) {
          ctx.globalAlpha = share;
          ctx.fillRect(0, y - thickness / 2, width, thickness);
        }
      else {
        const columns = Math.floor(width / spacing - 0.5);
        const from = (width - columns * spacing) / 2;
        for (const [thickness, share] of LINE) {
          const radius = (thickness + DOT) / 2;
          ctx.globalAlpha = share;
          ctx.beginPath();
          for (let n = 0; n <= columns; n++) {
            const x = from + n * spacing;
            ctx.moveTo(x + radius, y);
            ctx.arc(x, y, radius, 0, 2 * Math.PI);
          }
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Fills the whole page, `widthPx` wide, from the origin of the context. Beyond the last page of the
   * layout there is only paper, for leaves that a binding adds.
   */
  draw(ctx: Context2D, book: LaidOutBook, pageIndex: number, widthPx: number): void {
    finish(this.drawSteps(ctx, book, pageIndex, widthPx));
  }

  /**
   * `draw`, a run of glyphs at a time. Leave the context alone until it has finished. With `rows`, only what lies between
   * these two of the picture's rows is drawn, beginning at the origin.
   */
  *drawSteps(
    ctx: Context2D,
    book: LaidOutBook,
    pageIndex: number,
    widthPx: number,
    rows?: { top: number; bottom: number },
  ): Steps<void> {
    const page = book.pages[pageIndex];
    if (!page && !(pageIndex >= book.pages.length)) throw new RangeError(`No page ${pageIndex}`);
    const { ink: own, ruling } = book as TypesetBook;
    const ink = (this.#ink = { ...defaultInk, ...own, ...this.#asked });
    const k = widthPx / book.trim.width;
    const { top, bottom } = rows ?? { top: 0, bottom: Math.round(book.trim.height * k) };
    const isIn = (item: DisplayItem): boolean => {
      if (!rows || !('size' in item)) return true;
      const reach = 2 * REACH * item.size * k;
      return item.y * k + reach > top && item.y * k - reach < bottom;
    };
    const items = (page?.items ?? []).filter(isIn);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = ink.paper;
    ctx.fillRect(0, 0, widthPx, bottom - top);

    if (ruling && isRuled(page?.kind ?? 'blank')) this.#rule(ctx, ruling, book, k, top);

    for (const item of items) {
      yield;
      if (item.type === 'link') continue;
      if (item.type === 'image') {
        this.#picture(ctx, item, k, top);
        continue;
      }
      ctx.fillStyle = ink[item.color ?? 'text'];
      if (item.type === 'system-text') this.#systemText(ctx, item, k, top);
      else if (item.type === 'rule') {
        ctx.setTransform(k, 0, 0, k, 0, -top);
        ctx.fillRect(item.x, item.y, item.width, item.height);
      } else if (item.type === 'path') {
        let path = this.#paths.get(item.d);
        if (!path) this.#paths.set(item.d, (path = new Path2D(item.d)));
        const s = item.scale * k;
        ctx.setTransform(s, 0, 0, s, item.x * k, item.y * k - top);
        ctx.fill(path);
      } else {
        const s = (item.size / this.#faces.get(item.font)!.unitsPerEm) * k;
        const sx = s * (item.scaleX ?? 1);
        for (let i = 0; i < item.glyphs.length; i++) {
          const path = this.#glyph(item.font, item.glyphs[i]!);
          if (!path) continue;
          const y = (item.y - (item.dys?.[i] ?? 0)) * k - top;
          ctx.setTransform(sx, 0, 0, -s, item.xs[i]! * k, y);
          ctx.fill(path);
        }
      }
    }
    ctx.restore();
  }
}

/** Enough for the tallest letters and deepest descenders of a line, as a multiple of the size of its type. */
export const REACH = 1.3;

export interface PageRasterizerOptions {
  loadFont: FontLoader;
  ink?: Partial<PageInk>;
  /** Fetches `src` as a URL unless given. */
  loadImage?: ImageLoader;
}

/** Works wherever there is a canvas: in a page, or in a worker through `OffscreenCanvas`. */
export async function createPageRasterizer(
  book: LaidOutBook,
  options: PageRasterizerOptions,
): Promise<PageRasterizer> {
  const painter = await PagePainter.forBook(book, options.loadFont, options.ink, options.loadImage);
  const aspect = book.trim.height / book.trim.width;
  return {
    pageCount: book.pages.length,
    aspect,
    async rasterize(pageIndex, widthPx) {
      const canvas = createCanvas(widthPx, Math.round(widthPx * aspect));
      const ctx = canvas.getContext('2d', CONTEXT) as Context2D | null;
      if (!ctx) throw new Error('No 2D canvas context');
      await painter.prepare(book, pageIndex);
      painter.draw(ctx, book, pageIndex, widthPx);
      return canvas;
    },
  };
}

function createCanvas(width: number, height: number): Exclude<PageImage, ImageBitmap> {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
