import { createHash } from 'node:crypto';
import type { Client } from '@notionhq/client';
import { imageType } from './image-type.ts';
import { uploadFile, type AttachedFile } from './upload.ts';

/** An image that was uploaded to the page. */
export interface PageImage {
  /** The block's ID. */
  id: string;
  /** Signed by Notion, for an hour. */
  url: string;
}

/** An image as the book refers to it. `src` is the name of a file in the same property as the book. */
export interface BookImage {
  src: string;
  width?: number;
  height?: number;
}

/**
 * Largest file, bytes: what Notion takes from workspaces on its free plan. Notion's documentation gives neither the memory
 * of a Worker nor whether native modules work there, so larger images are left out and not scaled down.
 */
const maximumBytes = 5 * 1024 * 1024;
/** Small files can hold pictures that would fill the memory of a browser. */
const maximumPixels = 40_000_000;
/** Limits for one page. Images are taken in the order of the page; captions stand in for the rest. */
const maximumTotal = 40 * 1024 * 1024;
const maximumImages = 20;
/** Notion documents no limit to the files of a property, but several of its lists are cut off after this many. */
const maximumFiles = 25;
/** How long to go on starting downloads, and to wait for each, milliseconds. */
const budget = 60_000;
const timeout = 15_000;
/** Downloads at a time. */
const abreast = 3;

/** `page-image-<fingerprint of the file>.<type>`, a form that no one arrives at by chance. */
export const isBookImage = (name: string): boolean =>
  /^page-image-[0-9a-f]{32}\.(png|jpg|gif|webp|avif)$/.test(name);

/**
 * Copies the images of a page into files that can be attached beside its book, since their own addresses expire.
 * Whatever cannot be copied is missing from `images`, and never keeps the rest of the book from being published.
 *
 * @param present names of the Worker's files that are attached already
 * @param others how many files the property has besides
 */
export async function copyImages(
  notion: Client,
  found: PageImage[],
  present: readonly string[],
  others: number,
): Promise<{ images: Map<string, BookImage>; uploads: Map<string, AttachedFile> }> {
  const images = new Map<string, BookImage>();
  const uploads = new Map<string, AttachedFile>();
  // One place is for the book.
  const most = Math.min(maximumImages, maximumFiles - 1 - others);
  const names = new Set<string>();
  const end = Date.now() + budget;
  let total = 0;
  const downloads: Promise<Buffer>[] = [];
  for (const [i, { id }] of found.entries()) {
    if (names.size >= most || total >= maximumTotal || Date.now() > end) break;
    // The next ones are on their way while this one is dealt with, as far as they are sure to be wanted.
    const ahead = i + Math.min(abreast, most - names.size);
    for (const { url } of found.slice(downloads.length, ahead)) {
      const next = download(url, maximumBytes);
      next.catch(() => {});
      downloads.push(next);
    }
    try {
      const data = await downloads[i]!;
      if (data.length > maximumTotal - total) throw new Error('too large');
      total += data.length;
      const type = imageType(data);
      if (!type) throw new Error('not an image that browsers show');
      if (type.size && type.size.width * type.size.height > maximumPixels)
        throw new Error('too many pixels');
      const hash = createHash('sha256').update(data).digest('hex').slice(0, 32);
      const src = `page-image-${hash}.${type.extension}`;
      if (!present.includes(src) && !uploads.has(src))
        uploads.set(src, await uploadFile(notion, src, data, type.mime));
      names.add(src);
      images.set(id, { src, ...type.size });
    } catch (error) {
      // Not the address, which is a key to the file.
      console.warn(`Image ${id} left out: ${error instanceof Error ? error.message : 'failed'}`);
    }
  }
  return { images, uploads };
}

async function download(url: string, limit: number): Promise<Buffer> {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`could not be fetched (${response.status})`);
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  // Leaving the loop closes the connection.
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > limit) throw new Error('too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
