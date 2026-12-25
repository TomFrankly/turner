import type { ShelfBook } from '@turner/core';
import { STUDY_WIDTH, studyPixels, type ImageStudy } from './study.ts';
import { drawSvg, isSvg } from './svg.ts';

/** A picture ready for printing, and what is known of it. */
export interface CoverImage {
  src: string;
  bitmap: ImageBitmap;
  study: ImageStudy;
}

export interface LoadOptions {
  signal?: AbortSignal;
  /** Longest side to keep in memory, in pixels. */
  maxSize?: number;
  /** Finds another address for the picture on the cover when one has failed, as when it has expired. */
  renew?: Renew | undefined;
  /** The same for the picture of its icon. */
  renewIcon?: Renew | undefined;
}

export type Renew = (failed: string) => Promise<string | undefined>;

/**
 * Fetches a picture and studies it. Whatever goes wrong, be it the network, a server that forbids reading from
 * another origin or a file that is no picture, the answer is `undefined`, and the book gets a cover without one.
 */
export async function loadCoverImage(
  src: string,
  { renew, ...options }: LoadOptions = {},
): Promise<CoverImage | undefined> {
  const image = await load(src, options);
  if (image || !renew || options.signal?.aborted) return image;
  const other = await renew(src).catch(() => undefined);
  return other && other !== src ? load(other, options) : undefined;
}

async function load(
  src: string,
  { signal, maxSize = 2400 }: Pick<LoadOptions, 'signal' | 'maxSize'>,
): Promise<CoverImage | undefined> {
  try {
    const response = await fetch(src, signal ? { signal } : {});
    if (!response.ok) return undefined;
    const blob = await response.blob();
    let bitmap = (await isSvg(blob))
      ? await drawSvg(blob, maxSize, signal)
      : await createImageBitmap(blob);
    // Icons of a few pixels and hairline strips have nothing to show.
    if (Math.min(bitmap.width, bitmap.height) < 8) {
      bitmap.close();
      return undefined;
    }
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest > maxSize) {
      const full = bitmap;
      bitmap = await createImageBitmap(full, {
        resizeWidth: Math.max(1, Math.round((full.width * maxSize) / longest)),
        resizeHeight: Math.max(1, Math.round((full.height * maxSize) / longest)),
        resizeQuality: 'high',
      });
      full.close();
    }
    return { src, bitmap, study: studyImage(bitmap) };
  } catch {
    return undefined;
  }
}

/** The pictures of a book: the one for its cover, and its icon if that is a picture. */
export async function loadBookImages(
  book: ShelfBook,
  options?: LoadOptions,
): Promise<{ art?: CoverImage; icon?: CoverImage }> {
  const iconUrl = book.icon && 'url' in book.icon ? book.icon.url : undefined;
  const [art, icon] = await Promise.all([
    book.coverUrl ? loadCoverImage(book.coverUrl, options) : undefined,
    iconUrl
      ? loadCoverImage(iconUrl, { ...options, renew: options?.renewIcon, maxSize: 256 })
      : undefined,
  ]);
  return { ...(art && { art }), ...(icon && { icon }) };
}

export function studyImage(image: ImageBitmap | OffscreenCanvas): ImageStudy {
  const rows = Math.min(
    STUDY_WIDTH * 2,
    Math.max(2, Math.round((STUDY_WIDTH * image.height) / image.width)),
  );
  const canvas = new OffscreenCanvas(STUDY_WIDTH, rows);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, STUDY_WIDTH, rows);
  const { data } = ctx.getImageData(0, 0, STUDY_WIDTH, rows);
  return studyPixels(data, STUDY_WIDTH, { width: image.width, height: image.height });
}
