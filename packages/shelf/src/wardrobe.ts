import type { BookSize, CoverArt, ShelfBook } from '@turner/core';
import { type BookDress, dress, paletteAround } from './dress.ts';
import { hash, loadFonts, paletteFromPixels } from './neighbours.ts';
import { drawImageCover, paintBack, paintFront, paintSpine } from './paint.ts';
import type { Context2D, Rect } from './sheet.ts';

/**
 * Where finished artwork comes from, for books that have more than a `coverUrl`: a composed jacket, for
 * instance. Panels left out are designed here to match the front.
 */
export interface ArtworkSource {
  artwork(book: ShelfBook, size: BookSize): Promise<Partial<CoverArt> | undefined>;
}

type Panel = CoverArt['front'];

interface Art {
  front?: Panel;
  spine?: Panel;
  back?: Panel;
  colors?: { cloth?: string; endpaper?: string };
}

/** Pictures being fetched at once, and decoded ones kept. */
const CONCURRENCY = 6;
const KEPT = 48;
/** Tall enough for the largest cover on the shelf; the book in the hand loads its own. */
const PICTURE_HEIGHT = 1100;

/** Decides how each book looks, and draws it. */
export class Wardrobe {
  readonly ready: Promise<void>;
  private readonly looks = new Map<string, BookDress>();
  private readonly pictures = new Map<string, Art | null>();
  private readonly pending = new Map<string, Promise<Art | null>>();
  private readonly waiting: (() => void)[] = [];
  private active = 0;

  constructor(private readonly source?: ArtworkSource) {
    // Without the typefaces the books are still legible, set in whatever serif there is.
    this.ready = loadFonts().catch(() => undefined);
  }

  look(book: ShelfBook): BookDress {
    let look = this.looks.get(book.id);
    if (!look) this.looks.set(book.id, (look = dress(book)));
    return look;
  }

  /** Forgets a book whose details have changed. */
  forget(id: string): void {
    this.looks.delete(id);
    this.pictures.delete(id);
  }

  hasArt(book: ShelfBook): boolean {
    return this.source !== undefined || book.coverUrl !== undefined;
  }

  /** Artwork already in memory: undefined if never asked for, null if there is none. */
  peek(book: ShelfBook): Art | null | undefined {
    return this.pictures.get(book.id);
  }

  /** Fetches artwork. Afterwards `look` may answer with colours taken from it. */
  load(book: ShelfBook, size: BookSize): Promise<Art | null> {
    const known = this.pictures.get(book.id);
    if (known !== undefined) return Promise.resolve(known);
    let request = this.pending.get(book.id);
    if (!request) {
      request = this.fetch(book, size).finally(() => this.pending.delete(book.id));
      this.pending.set(book.id, request);
    }
    return request;
  }

  spine(ctx: Context2D, area: Rect, book: ShelfBook, size: BookSize): void {
    const panel = this.peek(book)?.spine;
    if (panel) drawImageCover(ctx, panel, area, size.thickness / size.height);
    else paintSpine(ctx, area, book, this.look(book), size);
  }

  front(ctx: Context2D, area: Rect, book: ShelfBook, size: BookSize): void {
    const panel = this.peek(book)?.front;
    if (panel) drawImageCover(ctx, panel, area, size.width / size.height);
    else paintFront(ctx, area, book, this.look(book), size);
  }

  /** The whole case at reading resolution, drawn exactly as on the shelf. */
  async compose(book: ShelfBook, size: BookSize, pixelsPerCm = 72): Promise<CoverArt> {
    await this.ready;
    const art = await this.load(book, size);
    const look = this.look(book);
    const panel = (width: number, draw: (ctx: Context2D, area: Rect) => void) => {
      const canvas = new OffscreenCanvas(
        Math.max(1, Math.round(width * pixelsPerCm)),
        Math.round(size.height * pixelsPerCm),
      );
      const ctx = canvas.getContext('2d')!;
      draw(ctx, { x: 0, y: 0, width: canvas.width, height: canvas.height });
      // The alpha channel carries the gold; here the leaf is only a colour.
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = look.palette.accent;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas;
    };
    return {
      front: panel(size.width, (ctx, area) => this.front(ctx, area, book, size)),
      spine: panel(size.thickness, (ctx, area) => this.spine(ctx, area, book, size)),
      back: art?.back ?? panel(size.width, (ctx, area) => paintBack(ctx, area, book, look, size)),
      clothColor: look.palette.accent,
      endpaperColor: art?.colors?.endpaper ?? look.palette.endpaper,
    };
  }

  private async fetch(book: ShelfBook, size: BookSize): Promise<Art | null> {
    if (this.active >= CONCURRENCY) await new Promise<void>((go) => this.waiting.push(go));
    this.active++;
    let art: Art | null = null;
    try {
      const given = await this.source?.artwork(book, size);
      if (given) {
        art = { ...given, colors: { cloth: given.clothColor, endpaper: given.endpaperColor } };
      } else if (book.coverUrl) {
        art = { front: await loadPicture(book.coverUrl) };
      }
      if (art) this.recolour(book, art);
    } catch {
      // A missing picture is not worth an error: the book keeps its designed cover.
      art = null;
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
    this.pictures.set(book.id, art);
    this.evict();
    return art;
  }

  /** Takes the colour of the spine from the front, unless the owner chose one. */
  private recolour(book: ShelfBook, art: Art): void {
    const look = this.look(book);
    const pick = hash(book.title) / 2 ** 32;
    let accent = art.colors?.cloth;
    if (!accent && !book.color && art.front)
      accent = paletteFromPixels(thumbnail(art.front)).accent;
    if (!accent || !/^#[0-9a-f]{6}$/i.test(accent)) return;
    this.looks.set(book.id, {
      ...look,
      binding: 'jacket',
      gilt: false,
      palette: paletteAround(accent, pick),
    });
  }

  private evict(): void {
    for (const [id, art] of this.pictures) {
      if (this.pictures.size <= KEPT) return;
      if (!art) continue;
      if (art.front instanceof ImageBitmap) art.front.close();
      this.pictures.delete(id);
    }
  }
}

async function loadPicture(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
  const full = await createImageBitmap(await response.blob());
  if (full.height <= PICTURE_HEIGHT) return full;
  const reduced = await createImageBitmap(full, {
    resizeHeight: PICTURE_HEIGHT,
    resizeWidth: Math.round((full.width * PICTURE_HEIGHT) / full.height),
    resizeQuality: 'high',
  });
  full.close();
  return reduced;
}

function thumbnail(image: Panel): Uint8ClampedArray {
  const canvas = new OffscreenCanvas(32, 48);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, 32, 48);
  return ctx.getImageData(0, 0, 32, 48).data;
}
