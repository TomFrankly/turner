import type { PageRasterizer } from '@turner/core';
import { type Preparation, uploadInStrips } from '@turner/scene/warm-up';
import {
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
  Texture,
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

const CONCURRENCY = 2;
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
  private readonly uploads: { key: number; texture: Texture }[] = [];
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
    return this.uploads.length === 0 && this.running.size === 0 && this.nextKey() === undefined;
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
    (next.key % 2 === 1 ? this.fine : this.draft).set(next.key, next.texture);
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
  }

  private nextKey(): number | undefined {
    return this.wanted.find(
      (key) =>
        !this.running.has(key) &&
        !this.failed.has(key) &&
        !(key % 2 === 1 ? this.fine : this.draft).has(key) &&
        !this.uploads.some((upload) => upload.key === key),
    );
  }

  private pull(): void {
    while (!this.disposed && this.running.size < CONCURRENCY) {
      const key = this.nextKey();
      if (key === undefined) return;
      this.running.add(key);
      void this.load(key);
    }
  }

  private async load(key: number): Promise<void> {
    const width = key % 2 === 1 ? this.options.fineWidth : this.options.draftWidth;
    try {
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
