/**
 * Lays a book out in the browser and shows it spread by spread. `?page=12&width=900`; add
 * `&specimen` for a short book that uses every construct.
 */
import type { Book } from '@turner/core';
import bookUrl from '../../../books/age-of-innocence/book.json?url';
import { fixture } from '../test/fixture.ts';
import { createPageRasterizer, createTypesetter } from '../src/index.ts';

const fonts = import.meta.glob<string>('../fonts/*.ttf', {
  query: '?url',
  import: 'default',
  eager: true,
});
const loadFont = async (file: string): Promise<ArrayBuffer> =>
  (await fetch(fonts[`../fonts/${file}`]!)).arrayBuffer();

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const query = new URLSearchParams(location.search);
const width = Number(query.get('width') ?? 640);
const input = element<HTMLInputElement>('page');

const book = query.has('specimen') ? fixture : ((await (await fetch(bookUrl)).json()) as Book);
const typesetter = await createTypesetter({ loadFont });
const started = performance.now();
const laidOut = typesetter.layout(book);
const elapsed = performance.now() - started;
const rasterizer = await createPageRasterizer(laidOut, { loadFont });

let left = 0;
async function show(page: number): Promise<void> {
  // Versos have odd indices; the spread that holds `page` starts on one, or on the lone first page.
  left = Math.max(-1, page % 2 === 0 ? page - 1 : page);
  const indices = [left, left + 1].filter((i) => i >= 0 && i < rasterizer.pageCount);
  const drawn = performance.now();
  const images = await Promise.all(indices.map((i) => rasterizer.rasterize(i, width)));
  const drawTime = performance.now() - drawn;
  element('spread').replaceChildren(
    ...images.map((image) => {
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      canvas.style.width = `${image.width / devicePixelRatio}px`;
      return canvas;
    }),
  );
  input.value = String(page);
  element('status').textContent =
    `${laidOut.pages.length} pages set in ${elapsed.toFixed(0)} ms; spread drawn in ${drawTime.toFixed(0)} ms`;
}

const step = (by: number): void => {
  const target = left + by;
  if (target >= -1 && target < rasterizer.pageCount) void show(Math.max(0, target));
};
element('back').onclick = () => step(-2);
element('next').onclick = () => step(2);
input.onchange = () => void show(Number(input.value));
document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') step(2);
  if (e.key === 'ArrowLeft') step(-2);
});
await show(Number(query.get('page') ?? 0));
Object.assign(globalThis, { show, laidOut });
