export interface Place {
  pageIndex: number;
  /** Length of the layout that `pageIndex` refers to; a different setting shifts every page. */
  pageCount: number;
}

/** Small things kept between visits. Reading or writing never throws, whatever the browser allows. */
export const memory = {
  recallPlace(bookId: string, pageCount: number): number | undefined {
    const place = read<Place>(`turner:place:${bookId}`);
    if (!place || !(place.pageCount > 0) || !(place.pageIndex >= 0)) return undefined;
    if (place.pageCount === pageCount) return place.pageIndex;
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
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Forgetting is an acceptable outcome.
  }
}
