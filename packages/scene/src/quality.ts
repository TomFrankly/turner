/** `least` is for devices that have run out of memory with `low`. */
export type Quality = 'least' | 'low' | 'medium' | 'high';

export interface QualitySettings {
  /** Upper bound on device pixels per CSS pixel. */
  maxPixelRatio: number;
  /** A small frame may be finer than that, as long as it has no more pixels than this altogether. */
  finerBelow?: number;
  /** MSAA samples. */
  samples: number;
  occlusion: 'off' | 'half' | 'full';
  shadowMapHeight: number;
  patternSize: number;
  motes: number;
  hazeSteps: number;
  /** Shadows of a book in the air, pixels each way. */
  bookShadowMap: number;
  /** Spines and covers on the shelves that can be drawn from close by, at 0.7 and 2 MB. */
  nearSpines: number;
  nearCovers: number;
  /** Longer side at which pictures for covers on the shelves are kept in main memory. */
  pictureSize: number;
  /** Covers of the book in the hand. */
  coverPixelsPerCm: number;
  /** Width of a page being read. It takes 5.3 bytes for each pixel, and there are six to eight of them. */
  pageWidth: number;
  /** Pages kept, and small pictures of pages for those that are only glimpsed. */
  pagesKept: number;
  glimpsesKept: number;
}

/** Where memory is no concern. */
const AMPLE = {
  bookShadowMap: 2048,
  nearSpines: 128,
  nearCovers: 24,
  pictureSize: 1100,
  coverPixelsPerCm: 96,
  pageWidth: 1792,
  pagesKept: 8,
  glimpsesKept: 48,
};

export const QUALITY: Record<Quality, QualitySettings> = {
  least: {
    maxPixelRatio: 1.5,
    samples: 0,
    occlusion: 'off',
    shadowMapHeight: 1024,
    patternSize: 256,
    motes: 300,
    hazeSteps: 6,
    bookShadowMap: 1024,
    nearSpines: 24,
    nearCovers: 6,
    pictureSize: 640,
    coverPixelsPerCm: 48,
    pageWidth: 1088,
    pagesKept: 6,
    glimpsesKept: 16,
  },
  low: {
    maxPixelRatio: 1.5,
    finerBelow: 600_000,
    samples: 2,
    occlusion: 'off',
    shadowMapHeight: 2048,
    patternSize: 512,
    motes: 1200,
    hazeSteps: 10,
    bookShadowMap: 1024,
    nearSpines: 40,
    nearCovers: 12,
    pictureSize: 768,
    coverPixelsPerCm: 64,
    pageWidth: 1280,
    pagesKept: 6,
    glimpsesKept: 20,
  },
  medium: {
    maxPixelRatio: 2,
    samples: 4,
    occlusion: 'half',
    shadowMapHeight: 4096,
    patternSize: 768,
    motes: 2600,
    hazeSteps: 16,
    ...AMPLE,
  },
  high: {
    maxPixelRatio: 2,
    samples: 4,
    occlusion: 'full',
    shadowMapHeight: 4096,
    patternSize: 1024,
    motes: 4200,
    hazeSteps: 24,
    ...AMPLE,
  },
};
