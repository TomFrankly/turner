/**
 * Lays a book out in the browser and shows it spread by spread. `?page=12&width=900`; add
 * `&book=specimen`, `&book=notes` or `&book=many` for test matter, and any of the reading choices:
 * `&size=6&typeface=literata&spacing=open&margins=narrow&align=ragged&weight=heavy&hyphenation=off`.
 */
import type { Book } from '@turner/core';
import bookUrl from '../../../books/age-of-innocence/book.json?url';
import { fixture } from '../test/fixture.ts';
import { manyNotes, notes } from '../test/notes.ts';
import {
  createPageRasterizer,
  createTypesetter,
  readingStyle,
  type ImageLoader,
  type ReadingChoices,
} from '../src/index.ts';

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

/** A picture for the notes: dusk over water. */
const loadImage: ImageLoader = async () => {
  const canvas = new OffscreenCanvas(1200, 760);
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, 760);
  sky.addColorStop(0, '#5d7486');
  sky.addColorStop(0.52, '#e6c9a0');
  sky.addColorStop(0.53, '#7d8f94');
  sky.addColorStop(1, '#2d3d47');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1200, 760);
  ctx.fillStyle = '#26313a';
  for (const [x, w, h] of [
    [120, 210, 150],
    [330, 90, 230],
    [420, 320, 120],
    [900, 40, 90],
  ] as const) {
    ctx.fillRect(x, 400 - h, w, h);
  }
  return canvas.convertToBlob();
};

const samples: Record<string, Book> = { specimen: fixture, notes, many: manyNotes };
const book = samples[query.get('book') ?? ''] ?? ((await (await fetch(bookUrl)).json()) as Book);
const { size, hyphenation, ...others } = Object.fromEntries(query);
const choices = { ...others, hyphenation: hyphenation !== 'off' } as ReadingChoices;
if (size) choices.size = Number(size);
const typesetter = await createTypesetter({ loadFont, book, style: readingStyle(choices) });
const started = performance.now();
const laidOut = typesetter.layout(book);
const elapsed = performance.now() - started;
const rasterizer = await createPageRasterizer(laidOut, { loadFont, loadImage });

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
