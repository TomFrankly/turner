import { readFile } from 'node:fs/promises';
import type { FontLoader } from './fonts.ts';

/** Reads the fonts that ship with this package, for scripts and tests running in Node. */
export const loadBundledFont: FontLoader = async (file) => {
  const data = await readFile(new URL(`../fonts/${file}`, import.meta.url));
  return new Uint8Array(data).buffer;
};
