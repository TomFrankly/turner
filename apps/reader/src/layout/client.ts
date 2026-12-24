import type { PageRasterizer } from '@octavo/core';
import type { LayoutSummary } from './folios.ts';
import { LISTENING, type OpenRequest, type Reply, type Request, type Results } from './protocol.ts';

type Body<T extends Request['type']> = Omit<Extract<Request, { type: T }>, 'id' | 'type'>;

/** Typesets and draws pages on another thread, so that neither ever costs a frame. */
export class LayoutService {
  readonly #worker = new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
    name: 'layout',
  });
  readonly #waiting = new Map<
    number,
    { resolve(value: never): void; reject(reason: Error): void }
  >();
  /** Requests made before the worker is listening; `undefined` once it is. */
  #early: Request[] | undefined = [];
  #lastId = 0;

  constructor() {
    this.#worker.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
      if (data.id === LISTENING) {
        for (const request of this.#early ?? []) this.#worker.postMessage(request);
        this.#early = undefined;
        return;
      }
      const waiting = this.#waiting.get(data.id);
      this.#waiting.delete(data.id);
      if (data.ok) waiting?.resolve(data.result as never);
      else waiting?.reject(new Error(data.message));
    });
    this.#worker.addEventListener('error', (event) => {
      const reason = new Error(event.message || 'The page layout worker could not start.');
      for (const { reject } of this.#waiting.values()) reject(reason);
      this.#waiting.clear();
    });
  }

  open(request: OpenRequest): Promise<LayoutSummary> {
    return this.#ask('open', { request });
  }

  /** The words on each page, for assistive technology. */
  read(pageIndices: number[]): Promise<string[]> {
    return this.#ask('read', { pageIndices });
  }

  /** Usable before `open` has finished: drawing requests wait for the layout. */
  rasterizer(pageCount: number, aspect: number): PageRasterizer {
    return {
      pageCount,
      aspect,
      rasterize: (pageIndex, widthPx) =>
        this.#ask('rasterize', { pageIndex, widthPx: Math.round(widthPx) }),
    };
  }

  #ask<T extends Request['type']>(type: T, body: Body<T>): Promise<Results[T]> {
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      const request = { id, type, ...body } as unknown as Request;
      if (this.#early) this.#early.push(request);
      else this.#worker.postMessage(request);
    });
  }
}
