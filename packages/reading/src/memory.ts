import { anchorOfPage, pageOfAnchor } from '@turner/typeset/places';
import type { PageStarts, TextAnchor } from '@turner/core';

export interface Place {
  pageIndex: number;
  /** Length of the layout that `pageIndex` refers to; a different setting shifts every page. */
  pageCount: number;
  /** The words at the top of the page, by which it is found in any setting. */
  anchor?: TextAnchor | undefined;
}

/** What the browser has refused to keep, which lasts at least as long as the page. */
const refused = new Map<string, string>();

/** Small things kept between visits. Reading or writing never throws, whatever the browser allows. */
export const memory = {
  recallPlace(bookId: string, pageCount: number, starts?: PageStarts): number | undefined {
    const place = read<Place>(`turner:place:${bookId}`);
    if (!place || !(place.pageCount > 0) || !(place.pageIndex >= 0)) return undefined;
    const { anchor, pageIndex } = place;
    if (anchor && starts) {
      // Blank pages have the words of the next, by which that one would be found.
      const { section, offset } = anchorOfPage(starts, pageIndex);
      const isSame = section === anchor.section && offset === anchor.offset;
      if (isSame && place.pageCount === pageCount) return pageIndex;
      return pageOfAnchor(starts, anchor);
    }
    if (place.pageCount === pageCount) return pageIndex;
    return Math.min(pageCount - 1, Math.round((place.pageIndex / place.pageCount) * pageCount));
  },
  keepPlace(bookId: string, place: Place): void {
    write(`turner:place:${bookId}`, place);
  },
  recall<T>(name: string): T | undefined {
    return read<T>(`turner:${name}`);
  },
  keep(name: string, value: unknown): void {
    write(`turner:${name}`, value);
  },
};

function read<T>(key: string): T | undefined {
  try {
    const value = refused.get(key) ?? localStorage.getItem(key);
    return (JSON.parse(value ?? 'null') as T | null) ?? undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, value: unknown): void {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
    refused.delete(key);
  } catch {
    refused.set(key, text);
  }
}
