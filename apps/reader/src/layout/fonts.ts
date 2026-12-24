import type { FontLoader } from '@octavo/typeset';

const urls = import.meta.glob<string>('../../../../packages/typeset/fonts/*.{ttf,otf,woff2}', {
  query: '?url',
  import: 'default',
  eager: true,
});

/** Loads the typefaces bundled with the typesetter by file name. */
export const loadFont: FontLoader = async (file) => {
  const url = Object.entries(urls).find(([path]) => path.endsWith(`/${file}`))?.[1];
  if (!url) throw new Error(`No font called ${file} is bundled`);
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`The typeface ${file} could not be loaded (${response.status}).`);
  return response.arrayBuffer();
};
