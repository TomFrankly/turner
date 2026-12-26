import type { BookSize, CoverArt, ShelfBook } from '@turner/core';
import {
  composeCover,
  composeJacket,
  type CoverDesign,
  type CoverImage,
  designCover,
  loadBookImages,
  loadFonts,
  paintSteps,
  type JacketSpec,
  type PaintOptions,
  type Steps,
} from '@turner/cover';
import type { Context2D, Rect } from './sheet.ts';

/**
 * Where finished artwork comes from, for books that have more than a `coverUrl`: a composed jacket, for
 * instance. Panels left out are designed here, in the colour of the rest.
 */
export interface ArtworkSource {
  artwork(book: ShelfBook, size: BookSize): Promise<Partial<CoverArt> | undefined>;
}

/** Another address for a picture of a book, in place of one that has failed. */
export type RenewPicture = (bookId: string, failed: string) => Promise<string | undefined>;

/** What has been found for a book: finished panels, or pictures to design with. */
interface Art {
  given?: Partial<CoverArt>;
  art?: CoverImage;
  icon?: CoverImage;
}

/** Marks gold leaf in the alpha channel of a painted panel: this is gold, 1 is anything else. */
export const LEAF_ALPHA = 0.5;

/** Pictures being fetched at once, and decoded ones kept. */
const CONCURRENCY = 6;
const KEPT = 48;
/** Pictures that take longer than this are done without, ms. */
const PATIENCE = 20_000;

export interface WardrobeOptions {
  /** These find other addresses for pictures that could not be fetched. */
  cover?: RenewPicture;
  icon?: RenewPicture;
  /** Longer side of the pictures kept, for covers on the shelf; the book in the hand loads its own. */
  pictureSize?: number;
  /** Of the book in the hand. */
  pixelsPerCm?: number;
}

/** Decides how each book looks, and draws it. */
export class Wardrobe {
  readonly ready: Promise<void>;
  private readonly looks = new Map<string, JacketSpec>();
  /** Decoded pictures, the latest used last. */
  private readonly pictures = new Map<string, Art>();
  /** Books whose pictures have been asked for and answered, whether or not they are still in memory. */
  private readonly studied = new Set<string>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly waiting: (() => void)[] = [];
  private active = 0;

  constructor(
    private readonly source?: ArtworkSource,
    private readonly options: WardrobeOptions = {},
  ) {
    // Without the typefaces the books are still legible, set in whatever serif there is.
    this.ready = loadFonts().catch(() => undefined);
  }

  look(book: ShelfBook, size: BookSize): CoverDesign {
    let look = this.looks.get(book.id);
    if (!look) {
      look = designCover(book, undefined, { size });
      this.looks.set(book.id, look);
    }
    return look.design!;
  }

  /** Forgets a book whose details have changed. */
  forget(id: string): void {
    this.looks.delete(id);
    this.studied.delete(id);
    this.release(id);
  }

  /** Whether there may be pictures of a book that its design does not yet take into account. */
  awaitsArt(book: ShelfBook): boolean {
    return hasPictures(book, this.source) && !this.studied.has(book.id);
  }

  /** Whether everything that a design shows is at hand, so that it can be painted now. */
  isPaintable(book: ShelfBook): boolean {
    return !hasPictures(book, this.source) || this.pictures.has(book.id);
  }

  /** Fetches pictures, after which `look` answers with a design made for them. Never rejects. */
  load(book: ShelfBook, size: BookSize): Promise<void> {
    if (this.pictures.has(book.id)) return Promise.resolve();
    let request = this.pending.get(book.id);
    if (!request) {
      request = this.fetch(book, size).finally(() => this.pending.delete(book.id));
      this.pending.set(book.id, request);
    }
    return request;
  }

  /** Paints a panel in short steps. The pictures must be at hand: see `isPaintable`. */
  *paint(
    name: 'front' | 'spine',
    ctx: Context2D,
    area: Rect,
    book: ShelfBook,
    size: BookSize,
  ): Steps {
    const panel = this.recall(book)?.given?.[name];
    const width = name === 'spine' ? size.thickness : size.width;
    if (panel) drawPanel(ctx, panel, area, width / size.height);
    else yield* paintSteps(name, ctx, area, this.look(book, size), size, this.pictured(book));
  }

  /** The whole cover at reading resolution. */
  async compose(book: ShelfBook, size: BookSize): Promise<CoverArt> {
    const { pixelsPerCm } = this.options;
    const given = await this.source?.artwork(book, size).catch(() => undefined);
    if (given?.front && given.spine && given.back && given.clothColor && given.endpaperColor)
      return given as CoverArt;
    if (!given) return composeCover(book, { size, pixelsPerCm, ...this.renewing(book) });
    // The panels that are missing, as they are on the shelf.
    await this.load(book, size);
    return { ...(await composeJacket({ ...this.looks.get(book.id)!, pixelsPerCm })), ...given };
  }

  private renewing({ id }: ShelfBook) {
    const { cover, icon } = this.options;
    return {
      ...(cover && { renew: (failed: string) => cover(id, failed) }),
      ...(icon && { renewIcon: (failed: string) => icon(id, failed) }),
    };
  }

  private pictured(book: ShelfBook): PaintOptions {
    const pictures = this.recall(book);
    return { art: pictures?.art, icon: pictures?.icon, leafAlpha: LEAF_ALPHA };
  }

  private recall(book: ShelfBook): Art | undefined {
    const art = this.pictures.get(book.id);
    if (art) {
      this.pictures.delete(book.id);
      this.pictures.set(book.id, art);
    }
    return art;
  }

  private async fetch(book: ShelfBook, size: BookSize): Promise<void> {
    if (this.active >= CONCURRENCY) await new Promise<void>((go) => this.waiting.push(go));
    this.active++;
    try {
      const given = await this.source?.artwork(book, size).catch(() => undefined);
      const finished = given?.front && given.spine;
      const images = finished
        ? {}
        : await loadBookImages(book, {
            maxSize: this.options.pictureSize ?? 1100,
            ...this.renewing(book),
            signal: AbortSignal.timeout(PATIENCE),
          });
      const spec = designCover(dyed(book, given), images.art, { size });
      this.looks.set(book.id, given?.front ? asJacket(spec) : spec);
      this.pictures.set(book.id, { ...images, ...(given && { given }) });
      this.studied.add(book.id);
      this.evict();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }

  private evict(): void {
    for (const id of this.pictures.keys()) {
      if (this.pictures.size <= KEPT) return;
      this.release(id);
    }
  }

  private release(id: string): void {
    const art = this.pictures.get(id);
    art?.art?.bitmap.close();
    art?.icon?.bitmap.close();
    this.pictures.delete(id);
  }
}

const hasPictures = (book: ShelfBook, source: ArtworkSource | undefined): boolean =>
  source !== undefined ||
  book.coverUrl !== undefined ||
  (book.icon !== undefined && 'url' in book.icon);

/** A book in the colour of the panels that its owner supplied. */
const dyed = (book: ShelfBook, given: Partial<CoverArt> | undefined): ShelfBook =>
  given?.clothColor ? { ...book, color: given.clothColor } : book;

/** Finished artwork is printed on paper, whatever would have been designed for the book. */
function asJacket(spec: JacketSpec): JacketSpec {
  const design = spec.design!;
  if (design.binding === 'booklet') return spec;
  return { ...spec, design: { ...design, binding: 'jacket', gilt: false } };
}

/** Fills an area with a picture, trimmed to the shape of the panel that the area stands for. */
function drawPanel(
  ctx: Context2D,
  image: CoverArt['front'],
  { x, y, width, height }: Rect,
  aspect: number,
): void {
  const crop = Math.min(image.width, image.height * aspect);
  const tall = Math.min(image.height, image.width / aspect);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    image,
    (image.width - crop) / 2,
    (image.height - tall) / 2,
    crop,
    tall,
    x,
    y,
    width,
    height,
  );
}
