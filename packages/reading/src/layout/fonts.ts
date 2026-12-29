import type { FontLoader } from '@turner/typeset';

const urls = import.meta.glob<string>('../../../typeset/fonts/*.{ttf,otf,woff2}', {
  query: '?url',
  import: 'default',
  eager: true,
});

const loaded = new Map<string, Promise<ArrayBuffer>>();

/** Loads the typefaces bundled with the typesetter by file name, each once: they are wanted for setting and for drawing. */
export const loadFont: FontLoader = (file) => {
  let font = loaded.get(file);
  if (!font) {
    loaded.set(file, (font = fetchFont(file)));
    font.catch(() => loaded.delete(file));
  }
  return font;
};

async function fetchFont(file: string): Promise<ArrayBuffer> {
  const url = Object.entries(urls).find(([path]) => path.endsWith(`/${file}`))?.[1];
  if (!url) throw new Error(`No font called ${file} is bundled`);
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`The typeface ${file} could not be loaded (${response.status}).`);
  return response.arrayBuffer();
}
