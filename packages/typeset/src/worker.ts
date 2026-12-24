/// <reference lib="webworker" />
import type { Book, LaidOutBook } from '@turner/core';
import type { PagePainter } from './raster.ts';
import { measureImages } from './images.ts';
import type { WorkerReply, WorkerRequest } from './worker-client.ts';

// HarfBuzz initialises with top-level await, and messages that arrive before a worker's listener
// exists are lost. Importing it dynamically lets the listener below register at once.
const modules = Promise.all([import('./typesetter.ts'), import('./raster.ts')]);

let fontBase = '';
let painter: Promise<PagePainter> | undefined;
let current: LaidOutBook | undefined;

const loadFont = async (file: string): Promise<ArrayBuffer> => {
  const response = await fetch(new URL(file, fontBase));
  if (!response.ok) throw new Error(`Cannot load font ${file}: ${response.status}`);
  return response.arrayBuffer();
};

async function answer(request: WorkerRequest): Promise<[WorkerReply['result'], Transferable[]]> {
  const [{ BookTypesetter }, { PagePainter }] = await modules;
  switch (request.type) {
    case 'layout': {
      const book: Book = request.book;
      const typesetter = await BookTypesetter.create({
        loadFont,
        book,
        ...(request.style ? { style: request.style } : {}),
      });
      return [typesetter.layout(await measureImages(book)), []];
    }
    case 'open':
      current = request.book;
      painter = PagePainter.forBook(request.book, loadFont, request.ink);
      await painter;
      return [undefined, []];
    case 'rasterize': {
      if (!painter || !current) throw new Error('No book is open');
      const { trim } = current;
      const { pageIndex, widthPx } = request;
      const canvas = new OffscreenCanvas(widthPx, Math.round((widthPx * trim.height) / trim.width));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('No 2D canvas context');
      const ready = await painter;
      await ready.prepare(current, pageIndex);
      ready.draw(ctx, current, pageIndex, widthPx);
      const image = canvas.transferToImageBitmap();
      return [image, [image]];
    }
  }
}

addEventListener(
  'message',
  async ({ data }: MessageEvent<{ id: number; fontBase: string; request: WorkerRequest }>) => {
    fontBase = data.fontBase;
    try {
      const [result, transfer] = await answer(data.request);
      postMessage({ id: data.id, result } satisfies WorkerReply, { transfer });
    } catch (error) {
      postMessage({ id: data.id, error: String(error) } satisfies WorkerReply);
    }
  },
);
