import type { PageRasterizer } from '@turner/core';
import type { LayoutSummary } from './folios.ts';
import {
  LISTENING,
  type LayoutCalls,
  type Method,
  type OpenRequest,
  type Reply,
  type Request,
  type TextPlace,
} from './protocol.ts';

export type LayoutThread = 'auto' | 'worker' | 'main';

/** One book being set or read. Every method may be called before `ready`, and waits for it. */
export interface Layout {
  readonly ready: Promise<LayoutSummary>;
  /** The caller states the size it has built the book for; pages beyond it are never asked for. */
  rasterizer(pageCount: number, aspect: number): PageRasterizer;
  /** The words on each page, for assistive technology. */
  read(pageIndices: number[]): Promise<string[]>;
  /** Where in the text a page begins; undefined for pages that belong to no section. */
  placeOf(pageIndex: number): Promise<TextPlace | undefined>;
  /** The page on which a place in the text falls. */
  pageOf(place: TextPlace): Promise<number>;
  /** Stops any work on this layout and forgets it. */
  close(): void;
}

/** Length of a slice of work on the page's own thread, ms: a third of a frame. */
const SLICE = 5;
/** A worker that has said nothing for this long is not coming, ms. */
const PATIENCE = 20_000;

/**
 * Sets and draws books on another thread. Where workers are blocked, as in some sandboxed frames, it does
 * the same on the page's own thread, a few milliseconds at a time.
 */
export class LayoutService {
  readonly #calls: Promise<LayoutCalls & { dispose(): void }>;
  #lastLayout = 0;
  #thread: Exclude<LayoutThread, 'auto'> | undefined;

  constructor({ thread = 'auto' }: { thread?: LayoutThread } = {}) {
    const worker = thread === 'main' ? Promise.reject() : WorkerCalls.start();
    this.#calls = worker.then(
      (calls) => {
        this.#thread = 'worker';
        return calls;
      },
      async (reason: unknown) => {
        if (thread === 'worker') throw reason;
        requireWebAssembly();
        this.#thread = 'main';
        const { LayoutEngine } = await import('./engine.ts');
        return new LayoutEngine(SLICE);
      },
    );
    this.#calls.catch(() => {}); // Reported by whichever call is made first.
  }

  /** Where the work is done, once that is known. */
  get thread(): Exclude<LayoutThread, 'auto'> | undefined {
    return this.#thread;
  }

  open(request: OpenRequest): Layout {
    const id = ++this.#lastLayout;
    const ready = this.#calls.then((calls) => calls.open(id, request));
    ready.catch(() => {}); // The caller may not be listening yet.
    return {
      ready,
      rasterizer: (pageCount, aspect) => ({
        pageCount,
        aspect,
        rasterize: async (pageIndex, widthPx) =>
          (await this.#calls).rasterize(id, pageIndex, widthPx),
      }),
      read: async (pageIndices) => (await this.#calls).read(id, pageIndices),
      placeOf: async (pageIndex) => (await this.#calls).placeOf(id, pageIndex),
      pageOf: async (place) => (await this.#calls).pageOf(id, place),
      close: () => {
        this.#calls.then((calls) => calls.close(id)).catch(() => {});
      },
    };
  }

  dispose(): void {
    this.#calls.then((calls) => calls.dispose()).catch(() => {});
  }
}

/** Type is shaped by HarfBuzz, which is compiled to WebAssembly. */
export class WebAssemblyBlockedError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      'This page does not allow WebAssembly, which is needed to set the type. If you run this site, add ' +
        "'wasm-unsafe-eval' to script-src in its Content-Security-Policy.",
      options,
    );
    this.name = 'WebAssemblyBlockedError';
  }
}

function requireWebAssembly(): void {
  try {
    // The smallest valid module: the magic number and the version.
    new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
  } catch (cause) {
    throw new WebAssemblyBlockedError({ cause });
  }
}

class WorkerCalls implements LayoutCalls {
  readonly #worker: Worker;
  readonly #waiting = new Map<
    number,
    { resolve(value: never): void; reject(error: Error): void }
  >();
  #lastId = LISTENING;

  private constructor(worker: Worker) {
    this.#worker = worker;
    worker.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
      const waiting = this.#waiting.get(data.id);
      this.#waiting.delete(data.id);
      if ('error' in data) waiting?.reject(new Error(data.error));
      else waiting?.resolve(data.result as never);
    });
    worker.addEventListener('error', (event) => {
      this.#fail(new Error(event.message || 'The page layout worker stopped.'));
    });
  }

  /** Rejects where workers are blocked, which browsers report in different ways and some not at all. */
  static async start(): Promise<WorkerCalls> {
    const calls = new WorkerCalls(
      new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'layout' }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        calls.#waiting.set(LISTENING, { resolve, reject });
        timer = setTimeout(() => reject(new Error('The worker did not start.')), PATIENCE);
      });
      return calls;
    } catch (error) {
      calls.dispose();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  open(...args: Parameters<LayoutCalls['open']>) {
    return this.#ask('open', args);
  }

  rasterize(...args: Parameters<LayoutCalls['rasterize']>) {
    return this.#ask('rasterize', args);
  }

  read(...args: Parameters<LayoutCalls['read']>) {
    return this.#ask('read', args);
  }

  placeOf(...args: Parameters<LayoutCalls['placeOf']>) {
    return this.#ask('placeOf', args);
  }

  pageOf(...args: Parameters<LayoutCalls['pageOf']>) {
    return this.#ask('pageOf', args);
  }

  close(...args: Parameters<LayoutCalls['close']>) {
    return this.#ask('close', args);
  }

  dispose(): void {
    this.#worker.terminate();
    this.#fail(new DOMException('The layout service has been shut down.', 'AbortError'));
  }

  #fail(reason: Error): void {
    for (const { reject } of this.#waiting.values()) reject(reason);
    this.#waiting.clear();
  }

  #ask<M extends Method>(method: M, args: Parameters<LayoutCalls[M]>): ReturnType<LayoutCalls[M]> {
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.#worker.postMessage({ id, method, args } satisfies Request);
    }) as ReturnType<LayoutCalls[M]>;
  }
}
