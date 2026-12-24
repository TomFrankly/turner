/**
 * A wall of covers. Click one to see it at full size.
 *
 *   npx vite packages/cover --port 5324     then open /demo/wall.html
 */
import type { BookSize, ShelfBook } from '@turner/core';
import { deriveSize } from '../../library/src/size.ts';
import {
  composeCover,
  designCover,
  loadBookImages,
  loadFonts,
  paintFront,
  paintSpine,
} from '../src/index.ts';
import { demoBooks } from './books.ts';

/** Pixels per centimetre: about what a book on a shelf is given on a screen. */
const SMALL = Number(new URLSearchParams(location.search).get('scale') ?? 9);

const spines = document.querySelector<HTMLElement>('#spines')!;
const covers = document.querySelector<HTMLElement>('#covers')!;
const closeup = document.querySelector<HTMLDialogElement>('#closeup')!;

function canvasOf(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  const ratio = devicePixelRatio;
  canvas.width = Math.round(width * SMALL * ratio);
  canvas.height = Math.round(height * SMALL * ratio);
  canvas.style.width = `${canvas.width / ratio}px`;
  return canvas.getContext('2d')!;
}

/** Notes of a page or two have no boards. */
function sizeOf(book: ShelfBook): BookSize {
  const size = deriveSize(book);
  return book.wordCount && book.wordCount < 2000 ? { ...size, thickness: 0.35 } : size;
}

async function hang(book: ShelfBook) {
  const size = sizeOf(book);
  const front = canvasOf(size.width, size.height);
  const spine = canvasOf(size.thickness, size.height);
  covers.append(front.canvas);
  spines.append(spine.canvas);
  const images = await loadBookImages(book);
  const { design } = designCover(book, images.art, { size });
  for (const [ctx, paint] of [
    [front, paintFront],
    [spine, paintSpine],
  ] as const) {
    const { width, height } = ctx.canvas;
    paint(ctx, { x: 0, y: 0, width, height }, design!, size, images);
  }
  front.canvas.title = `${book.title}: ${design!.front.layout}, ${design!.art?.layout ?? design!.spine}`;
  front.canvas.onclick = () => void show(book);
}

async function show(book: ShelfBook) {
  const art = await composeCover(book, { size: sizeOf(book) });
  closeup.replaceChildren(
    ...[art.back, art.spine, art.front].map((source) => {
      const canvas = Object.assign(document.createElement('canvas'), {
        width: source.width,
        height: source.height,
      });
      canvas.getContext('2d')!.drawImage(source, 0, 0);
      return canvas;
    }),
  );
  closeup.showModal();
}

closeup.onclick = () => closeup.close();
await loadFonts();
const books = await demoBooks();
await Promise.all(books.map(hang));
const wanted = new URLSearchParams(location.search).get('book');
const chosen = wanted === null ? undefined : books.find(({ title }) => title.startsWith(wanted));
if (chosen) await show(chosen);
document.body.dataset.ready = 'true';
