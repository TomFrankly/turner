import type { FontLoader } from '../src/index.ts';

const fonts = import.meta.glob<string>('../fonts/*.ttf', {
  query: '?url',
  import: 'default',
  eager: true,
});

export const loadFont: FontLoader = async (file) =>
  (await fetch(fonts[`../fonts/${file}`]!)).arrayBuffer();
