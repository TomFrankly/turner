import { hash } from './palette.ts';

/** Numbers in [0, 1). */
export type Random = () => number;

/** Mulberry32, by Tommy Ettinger (public domain): the same seed gives the same numbers everywhere. */
export function randomFrom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A number in [0, 1) that depends only on `key`. */
export const chance = (key: string): number => randomFrom(hash(key))();

export const pick = <T>(items: readonly T[], at: number): T =>
  items[Math.min(items.length - 1, Math.floor(at * items.length))]!;
