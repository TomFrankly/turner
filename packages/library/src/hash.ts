/** A well-mixed number in [0, 1) that depends only on `key`: FNV-1a, finished as MurmurHash3 does. */
export function chance(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/** A number in [low, high) that depends only on `key`. */
export const between = (key: string, low: number, high: number): number =>
  low + (high - low) * chance(key);

/** Picks an item in proportion to its weight. `at` lies in [0, 1). */
export function weighted<T>(items: readonly T[], weight: (item: T) => number, at: number): T {
  const weights = items.map(weight);
  let left = at * weights.reduce((sum, w) => sum + w, 0);
  for (const [i, w] of weights.entries()) {
    left -= w;
    if (left < 0) return items[i]!;
  }
  return items.at(-1)!;
}
