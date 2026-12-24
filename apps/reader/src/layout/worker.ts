import type { Book, LaidOutBook, PageRasterizer } from '@octavo/core';
import { createPageRasterizer, createTypesetter } from '@octavo/typeset';
import { fingerprint, readCachedLayout, writeCachedLayout } from './cache.ts';
import { loadFont } from './fonts.ts';
import { summarize, type LayoutSummary } from './folios.ts';
import { pageText } from './page-text.ts';
import { LISTENING, type OpenRequest, type Reply, type Request, type Results } from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

/** Hash of the typesetter's source, injected at build time: a change to it invalidates stored layouts. */
declare const __TYPESETTER_VERSION__: string;

let layout: LaidOutBook | undefined;
let rasterizer: PageRasterizer | undefined;

/** Newest first: after a run of quick page turns, the page in view is the one asked for last. */
const pending: Extract<Request, { type: 'rasterize' }>[] = [];
let drawing = false;

self.addEventListener('message', ({ data }: MessageEvent<Request>) => {
  if (data.type === 'rasterize') {
    pending.push(data);
    void drawPending();
  } else {
    void answer(data.id, () =>
      data.type === 'open' ? open(data.request) : read(data.pageIndices),
    );
  }
});

self.postMessage({ id: LISTENING, ok: true, result: [] } satisfies Reply);

async function open({ bookId, bookUrl, style }: OpenRequest): Promise<LayoutSummary> {
  const response = await fetch(bookUrl);
  if (!response.ok)
    throw new Error(`The text of the book could not be loaded (${response.status}).`);
  const source = await response.text();

  const key = fingerprint(source, JSON.stringify(style), __TYPESETTER_VERSION__);
  layout = await readCachedLayout(bookId, key);
  if (!layout) {
    const book = JSON.parse(source) as Book;
    const typesetter = await createTypesetter({ loadFont, style, languages: [book.meta.language] });
    layout = typesetter.layout(book);
    void writeCachedLayout(bookId, key, layout);
  }
  rasterizer = await createPageRasterizer(layout, { loadFont });
  void drawPending();
  return summarize(layout);
}

function read(pageIndices: number[]): string[] {
  return pageIndices.map((index) => {
    const page = layout?.pages[index];
    return page ? pageText(page) : '';
  });
}

async function drawPending(): Promise<void> {
  if (drawing || !rasterizer) return;
  drawing = true;
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { id, pageIndex, widthPx } = next;
    await answer(id, async () => {
      const image = await rasterizer!.rasterize(pageIndex, widthPx);
      if (image instanceof ImageBitmap) return image;
      return createImageBitmap(image);
    });
    // Let newer requests in before drawing the next page.
    await new Promise((resolve) => setTimeout(resolve));
  }
  drawing = false;
}

async function answer(
  id: number,
  work: () => Promise<Results[keyof Results]> | Results[keyof Results],
): Promise<void> {
  try {
    const result = await work();
    const transfer = result instanceof ImageBitmap ? [result] : [];
    self.postMessage({ id, ok: true, result } satisfies Reply, transfer);
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    } satisfies Reply);
  }
}
