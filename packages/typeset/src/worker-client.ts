import type { Book, LaidOutBook, PageRasterizer } from '@octavo/core';
import type { PageInk } from './raster.ts';
import type { StyleOverrides } from './style.ts';

export type WorkerRequest =
  | { type: 'layout'; book: Book; style?: StyleOverrides }
  | { type: 'open'; book: LaidOutBook; ink?: Partial<PageInk> }
  | { type: 'rasterize'; pageIndex: number; widthPx: number };

export interface WorkerReply {
  id: number;
  result?: LaidOutBook | ImageBitmap;
  error?: string;
}

/** Layout and drawing off the main thread, so that neither can drop a frame. */
export interface TypesetWorker {
  layout(book: Book, style?: StyleOverrides): Promise<LaidOutBook>;
  /** Pages come back as `ImageBitmap`s. A worker holds one book open at a time. */
  createPageRasterizer(book: LaidOutBook, ink?: Partial<PageInk>): Promise<PageRasterizer>;
  dispose(): void;
}

export interface TypesetWorkerOptions {
  /** URL of the directory that serves this package's `fonts/`. */
  fontUrl: string;
}

/**
 * Starts the worker. Bundlers must emit it as an ES module, because HarfBuzz uses top-level await;
 * in Vite that is `worker: { format: 'es' }`.
 */
export function createTypesetWorker({ fontUrl }: TypesetWorkerOptions): TypesetWorker {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const fontBase = new URL(fontUrl.endsWith('/') ? fontUrl : `${fontUrl}/`, location.href).href;
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let count = 0;

  worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    const promise = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error === undefined) promise?.resolve(data.result);
    else promise?.reject(new Error(data.error));
  };
  worker.onerror = (event) => {
    for (const { reject } of waiting.values()) reject(new Error(event.message));
    waiting.clear();
  };
  const ask = <T>(request: WorkerRequest): Promise<T> =>
    new Promise((resolve, reject) => {
      const id = count++;
      waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      worker.postMessage({ id, fontBase, request });
    });

  return {
    layout: (book, style) => ask({ type: 'layout', book, ...(style ? { style } : {}) }),
    async createPageRasterizer(book, ink) {
      await ask({ type: 'open', book, ...(ink ? { ink } : {}) });
      return {
        pageCount: book.pages.length,
        aspect: book.trim.height / book.trim.width,
        rasterize: (pageIndex, widthPx) =>
          ask<ImageBitmap>({ type: 'rasterize', pageIndex, widthPx }),
      };
    },
    dispose: () => worker.terminate(),
  };
}
