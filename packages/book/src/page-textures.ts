import type { PageRasterizer } from '@turner/core';
import { type Preparation, STRIP, uploadInStrips } from '@turner/scene/warm-up';
import {
  Box2,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
  Texture,
  Vector2,
  type WebGLRenderer,
} from 'three';
import { LruCache } from './lru-cache.ts';

export type Tier = 'draft' | 'fine';

export interface PageTexturesOptions {
  /** Pixel width of pages glimpsed in motion. */
  draftWidth: number;
  /** Pixel width of pages being read. */
  fineWidth: number;
  /** Fine pages kept; each takes about 25 MB of video memory at 1792 px. */
  fineCapacity: number;
  draftCapacity: number;
}

/** A rasterizer that can also draw a part of a page, for pages whose content changes. */
export interface PatchingRasterizer extends PageRasterizer {
  /**
   * Draws the page as it is now, but only from `from` to `to`, fractions of its height, or a little more. `y` is the
   * row at which the picture belongs in one of the whole page of this width.
   */
  patch(
    page: number,
    widthPx: number,
    from: number,
    to: number,
  ): Promise<{ image: CanvasImageSource; y: number }>;
}

interface Band {
  from: number;
  to: number;
}

const CONCURRENCY = 2;
/** Out of view, changes that take more than this share of a page are drawn as a whole new picture, a little at a time. */
const PATCH_BELOW = 0.35;
/** Changed pages that are not in view are drawn again when there has been no change for so long, ms. */
const CALM = 400;
/** Time that uploads may take in one frame, ms. */
const BUDGET = 3;

const keyOf = (page: number, tier: Tier) => page * 2 + (tier === 'fine' ? 1 : 0);

/**
 * Page artwork on demand. `want` states which pages matter, most urgent first; `best` returns the
 * sharpest version at hand. Uploads are spread out over as many calls of `pump` as they need, to keep frames even.
 */
export class PageTextures {
  /** Set when a new texture has become available; cleared by whoever acts on it. */
  dirty = false;

  private readonly rasterizer: PageRasterizer;
  private readonly options: PageTexturesOptions;
  private readonly draft: LruCache<number, Texture>;
  private readonly fine: LruCache<number, Texture>;
  private wanted: number[] = [];
  private readonly wantedSet = new Set<number>();
  private readonly running = new Set<number>();
  private readonly failed = new Set<number>();
  private readonly uploads: { key: number; texture: Texture; row?: number }[] = [];
  /** Parts of pictures at hand, or on their way, that are out of date. */
  private readonly stale = new Map<number, Band>();
  private changed = -Infinity;
  private readonly onFirstImage: (image: CanvasImageSource) => void;
  private upload: Preparation | undefined;
  private seenImage = false;
  private disposed = false;

  constructor(
    rasterizer: PageRasterizer,
    options: PageTexturesOptions,
    onFirstImage: (image: CanvasImageSource) => void = () => {},
  ) {
    this.rasterizer = rasterizer;
    this.options = options;
    this.onFirstImage = onFirstImage;
    const release = (texture: Texture) => {
      texture.dispose();
      close(texture.image);
    };
    const pinned = (key: number) => this.wantedSet.has(key);
    this.draft = new LruCache(options.draftCapacity, release, pinned);
    this.fine = new LruCache(options.fineCapacity, release, pinned);
  }

  /** True once everything wanted is ready. */
  get complete(): boolean {
    return (
      this.uploads.length === 0 &&
      this.running.size === 0 &&
      this.stale.size === 0 &&
      this.nextKey() === undefined
    );
  }

  /**
   * The page has changed between these fractions of its height. What there is of it stays in use until the new is
   * at hand.
   */
  redraw(page: number, from = 0, to = 1): void {
    this.changed = performance.now();
    for (const tier of ['fine', 'draft'] as const) {
      const key = keyOf(page, tier);
      this.failed.delete(key);
      if (!this.has(key)) continue;
      const band = this.stale.get(key);
      this.stale.set(key, {
        from: Math.min(from, band?.from ?? 1),
        to: Math.max(to, band?.to ?? 0),
      });
    }
    this.pull();
  }

  best(page: number): Texture | undefined {
    return this.fine.get(keyOf(page, 'fine')) ?? this.draft.get(keyOf(page, 'draft'));
  }

  /** Also true of a page that there is nothing to draw on, or that could not be drawn. */
  isFine(page: number): boolean {
    const key = keyOf(page, 'fine');
    return page >= this.rasterizer.pageCount || this.fine.has(key) || this.failed.has(key);
  }

  /** Replaces the wish list. Pages outside the book are ignored. */
  want(wishes: readonly { page: number; tier: Tier }[]): void {
    this.wanted = wishes
      .filter(({ page }) => page >= 0 && page < this.rasterizer.pageCount)
      .map(({ page, tier }) => keyOf(page, tier));
    this.wantedSet.clear();
    for (const key of this.wanted) this.wantedSet.add(key);
    this.pull();
  }

  /** Goes on with uploading what is waiting. Call once per frame, with the renderer when known. */
  pump(renderer: WebGLRenderer | null): void {
    if (this.stale.size > 0) this.pull();
    // All in one frame, as a line may go from one of the pages in view to the other.
    for (const upload of this.uploads.filter(({ row }) => row !== undefined)) {
      this.uploads.splice(this.uploads.indexOf(upload), 1);
      this.applyPatch(renderer, upload.key, upload.texture, upload.row!);
    }
    const [next] = this.uploads;
    if (!next) return;
    if (renderer) {
      this.upload ??= uploadInStrips(renderer, next.texture);
      const until = performance.now() + BUDGET;
      while (!this.upload.next().done) if (performance.now() > until) return;
      this.upload = undefined;
      // The graphics card has it now, and in main memory it takes nearly as much again.
      close(next.texture.image);
    }
    this.uploads.shift();
    this.cacheOf(next.key).set(next.key, next.texture);
    this.dirty = true;
  }

  dispose(): void {
    this.disposed = true;
    this.draft.clear();
    this.fine.clear();
    for (const { texture } of this.uploads) {
      texture.dispose();
      close(texture.image);
    }
    this.uploads.length = 0;
    this.stale.clear();
  }

  /** Copied at one go, so that no line is ever seen half old and half new. */
  private applyPatch(
    renderer: WebGLRenderer | null,
    key: number,
    patch: Texture,
    row: number,
  ): void {
    const texture = this.cacheOf(key).get(key);
    if (texture && renderer) {
      const { width, height } = patch.image as { width: number; height: number };
      const rows = Math.max(1, Math.floor(STRIP / width));
      const { generateMipmaps } = texture;
      for (let y = 0; y < height; y += rows) {
        // In pieces, for which drivers have room already; a large one can make them set aside more, and keep it.
        const end = Math.min(height, y + rows);
        strip.min.set(0, y);
        strip.max.set(width, end);
        texture.generateMipmaps = generateMipmaps && end === height;
        renderer.copyTextureToTexture(patch, texture, strip, corner.set(0, row + y));
      }
      texture.generateMipmaps = generateMipmaps;
      this.dirty = true;
    } else if (texture) this.stale.set(key, { from: 0, to: 1 });
    patch.dispose();
    close(patch.image);
  }

  private cacheOf(key: number): LruCache<number, Texture> {
    return key % 2 === 1 ? this.fine : this.draft;
  }

  private has(key: number): boolean {
    return (
      this.running.has(key) ||
      this.cacheOf(key).has(key) ||
      this.uploads.some((upload) => upload.key === key)
    );
  }

  private nextKey(): number | undefined {
    return this.wanted.find((key) => !this.failed.has(key) && !this.has(key));
  }

  /** The changed picture to see to next: those in view at once, the others when it has become calm. */
  private nextStale(): number | undefined {
    if (this.stale.size === 0) return undefined;
    const calm = performance.now() - this.changed > CALM;
    const inView = this.inView();
    const ready = [...this.stale.keys()].filter(
      (key) =>
        !this.running.has(key) &&
        !this.uploads.some((upload) => upload.key === key) &&
        (calm || (inView.has(key >> 1) && (key % 2 === 1 || !this.fine.has(key + 1)))),
    );
    const urgency = (key: number) => (inView.has(key >> 1) ? 0 : 2) + (key % 2 === 1 ? 0 : 1);
    return ready.sort((a, b) => urgency(a) - urgency(b))[0];
  }

  private inView(): Set<number> {
    return new Set(this.wanted.slice(0, 2).map((key) => key >> 1));
  }

  private pull(): void {
    while (!this.disposed) {
      const stale = this.nextStale();
      const isUrgent = stale !== undefined && this.inView().has(stale >> 1);
      if (!isUrgent && this.running.size >= CONCURRENCY) return;
      const key = stale ?? this.nextKey();
      if (key === undefined) return;
      this.running.add(key);
      void this.load(key);
    }
  }

  private async load(key: number): Promise<void> {
    const width = key % 2 === 1 ? this.options.fineWidth : this.options.draftWidth;
    const band = this.stale.get(key);
    this.stale.delete(key);
    try {
      const { rasterizer } = this;
      // In view a change has to be seen at once, whatever its size, unless there is nothing to be kept.
      const most = this.inView().has(key >> 1) ? 1 : PATCH_BELOW;
      const isPatch = band && band.to - band.from < most;
      if (isPatch && 'patch' in rasterizer) {
        const patching = rasterizer as PatchingRasterizer;
        const { image, y } = await patching.patch(key >> 1, width, band.from, band.to);
        if (this.disposed) return close(image);
        const texture = pageTexture(image);
        texture.generateMipmaps = false;
        this.uploads.push({ key, texture, row: y });
        return;
      }
      const image = await this.rasterizer.rasterize(key >> 1, width);
      if (this.disposed) return close(image);
      if (!this.seenImage) {
        this.seenImage = true;
        this.onFirstImage(image);
      }
      this.uploads.push({ key, texture: pageTexture(image) });
    } catch (error) {
      if (this.disposed) return;
      this.failed.add(key);
      console.error(`Page ${key >> 1} could not be drawn`, error);
    } finally {
      this.running.delete(key);
      this.pull();
    }
  }
}

const corner = new Vector2();
const strip = new Box2();

/** Frees the pixels of a bitmap now rather than when it is collected. */
function close(image: unknown): void {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
}

/** Texture whose v runs downward from the top of the image, whatever kind of image it is. */
export function pageTexture(image: CanvasImageSource): Texture<unknown> {
  const texture = new Texture(image as HTMLCanvasElement);
  // ImageBitmaps ignore flipY, so nothing is flipped and geometry puts v = 0 at the head.
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 16;
  texture.needsUpdate = true;
  return texture;
}
