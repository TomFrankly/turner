import type { PatchingRasterizer } from '@turner/book';
import type { Book, LinkItem, PageRasterizer } from '@turner/core';
import type { ImageLoader } from '@turner/typeset';
import type { LayoutEngine } from './engine.ts';
import type { LayoutSummary } from './folios.ts';
import {
  LISTENING,
  type EditResult,
  type LayoutCalls,
  type Method,
  type OpenRequest,
  type Reply,
  type Request,
  type PictureReply,
  type PictureRequest,
} from './protocol.ts';

/** The text may still be on its way. */
export interface LayoutRequest extends Omit<OpenRequest, 'picturesFromPage' | 'book'> {
  book: Book | string | Promise<Book | string>;
}

export type LayoutThread = 'auto' | 'worker' | 'main';

/** One book being set or read. Every method may be called before `ready`, and waits for it. */
export interface Layout {
  readonly ready: Promise<LayoutSummary>;
  /** What can be read before `ready`; see `LayoutCalls`. */
  readonly opening: Promise<LayoutSummary | null>;
  /** The caller states the size it has built the book for; pages beyond it are never asked for. */
  rasterizer(pageCount: number, aspect: number): PageRasterizer & Partial<PatchingRasterizer>;
  /** Sets a changed text in place of the present one; see `LayoutCalls`. The pages are drawn anew from then on. */
  edit(book: Book, writing?: string): Promise<EditResult>;
  /** Gets ready for that in idle time. */
  prepareEdit(book: Book): Promise<void>;
  /** The words on each page, for assistive technology. */
  read(pageIndices: number[]): Promise<string[]>;
  /** The parts of each page that lead somewhere, in points. */
  links(pageIndices: number[]): Promise<LinkItem[][]>;
  /** Stops any work on this layout and forgets it. */
  close(): void;
}

/** Length of a slice of work on the page's own thread, ms: a third of a frame. */
const SLICE = 5;
/** While a reader waits, and what moves is slow enough for half as many frames. */
const LONG_SLICE = 14;
/** A worker that has said nothing for this long is not coming, ms. */
const PATIENCE = 20_000;

/**
 * Sets and draws books on another thread. Where workers are blocked, as in some sandboxed frames, it does
 * the same on the page's own thread, a few milliseconds at a time.
 */
export class LayoutService {
  readonly #calls: Promise<LayoutCalls & { dispose(): void }>;
  #lastLayout = 0;
  readonly #loaders = new Map<number, ImageLoader>();
  #thread: Exclude<LayoutThread, 'auto'> | undefined;

  #engine: LayoutEngine | undefined;
  #urgent = false;

  constructor({ thread = 'auto' }: { thread?: LayoutThread } = {}) {
    const loadPicture = async (layout: number, src: string) => {
      const load = this.#loaders.get(layout);
      if (!load) throw new DOMException('This layout has been closed.', 'AbortError');
      return load(src);
    };
    const worker = thread === 'main' ? Promise.reject() : WorkerCalls.start(loadPicture);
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
        this.#engine = new LayoutEngine(this.#urgent ? LONG_SLICE : SLICE, loadPicture);
        return this.#engine;
      },
    );
    this.#calls.catch(() => {}); // Reported by whichever call is made first.
  }

  /** Where the work is done, once that is known. */
  get thread(): Exclude<LayoutThread, 'auto'> | undefined {
    return this.#thread;
  }

  /** Set while there is nothing to do but wait for a text: it may then take more of the page's own thread. */
  set urgent(urgent: boolean) {
    if (urgent === this.#urgent) return;
    this.#urgent = urgent;
    if (this.#engine) this.#engine.budget = urgent ? LONG_SLICE : SLICE;
  }

  /** Loads what the first text in this style would otherwise have to wait for. */
  async warmUp(request: Parameters<LayoutCalls['warmUp']>[0]): Promise<void> {
    await (await this.#calls).warmUp(request);
  }

  /** `loadImage` fetches pictures where their `src` is not simply a URL that can be read from here. */
  open(request: LayoutRequest, loadImage?: ImageLoader): Layout {
    const id = ++this.#lastLayout;
    let closed = false;
    if (loadImage) this.#loaders.set(id, loadImage);
    const picturesFromPage = loadImage !== undefined;
    const opened = Promise.all([this.#calls, request.book]).then(([calls, book]) => {
      if (closed) throw new DOMException('This layout has been closed.', 'AbortError');
      const summary = calls.open(id, { ...request, book, picturesFromPage });
      summary.catch(() => {});
      return { calls, summary };
    });
    const ready = opened.then(({ summary }) => summary);
    ready.catch(() => {}); // The caller may not be listening yet.
    // `ready` tells of a text that never came; its pages have nothing to add, and stay blank.
    const drawn = opened.catch(() => new Promise<never>(() => {}));
    const opening = opened.then(({ calls }) => calls.opening(id)).catch(() => null);
    /** Pages there are for now. */
    let known = Infinity;
    void opening.then((summary) => summary && (known = summary.pageCount));
    ready.then(
      () => (known = Infinity),
      () => {},
    );
    return {
      ready,
      opening,
      rasterizer: (pageCount, aspect) => ({
        // What cannot be drawn yet must not hold up what can.
        get pageCount() {
          return Math.min(known, pageCount);
        },
        aspect,
        rasterize: async (pageIndex, widthPx) =>
          (await drawn).calls.rasterize(id, pageIndex, widthPx),
        patch: async (pageIndex, widthPx, from, to) =>
          (await drawn).calls.patch(id, pageIndex, widthPx, from, to),
      }),
      edit: async (book, writing) => (await opened).calls.edit(id, book, writing),
      prepareEdit: async (book) => (await opened).calls.prepareEdit(id, book),
      read: async (pageIndices) => (await opened).calls.read(id, pageIndices),
      links: async (pageIndices) => (await opened).calls.links(id, pageIndices),
      close: () => {
        closed = true;
        this.#loaders.delete(id);
        opened.then(({ calls }) => calls.close(id)).catch(() => {});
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

/** Throws `WebAssemblyBlockedError` where books cannot be set. */
export function requireWebAssembly(): void {
  try {
    // The smallest valid module: the magic number and the version.
    new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
  } catch (cause) {
    throw new WebAssemblyBlockedError({ cause });
  }
}

type PictureLoader = (layout: number, src: string) => ReturnType<ImageLoader>;

class WorkerCalls implements LayoutCalls {
  readonly #worker: Worker;
  readonly #waiting = new Map<
    number,
    { resolve(value: never): void; reject(error: Error): void }
  >();
  #lastId = LISTENING;

  private constructor(worker: Worker, loadPicture: PictureLoader) {
    this.#worker = worker;
    worker.addEventListener('message', ({ data }: MessageEvent<Reply | PictureRequest>) => {
      if ('picture' in data) {
        const { picture, layout, src } = data;
        const reply = (image: PictureReply['image']) =>
          worker.postMessage({ picture, image } satisfies PictureReply);
        loadPicture(layout, src).then(reply, () => reply(null));
        return;
      }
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
  static async start(loadPicture: PictureLoader): Promise<WorkerCalls> {
    const calls = new WorkerCalls(
      new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'layout' }),
      loadPicture,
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

  opening(...args: Parameters<LayoutCalls['opening']>) {
    return this.#ask('opening', args);
  }

  rasterize(...args: Parameters<LayoutCalls['rasterize']>) {
    return this.#ask('rasterize', args);
  }

  patch(...args: Parameters<LayoutCalls['patch']>) {
    return this.#ask('patch', args);
  }

  edit(...args: Parameters<LayoutCalls['edit']>) {
    return this.#ask('edit', args);
  }

  prepareEdit(...args: Parameters<LayoutCalls['prepareEdit']>) {
    return this.#ask('prepareEdit', args);
  }

  warmUp(...args: Parameters<LayoutCalls['warmUp']>) {
    return this.#ask('warmUp', args);
  }

  read(...args: Parameters<LayoutCalls['read']>) {
    return this.#ask('read', args);
  }

  links(...args: Parameters<LayoutCalls['links']>) {
    return this.#ask('links', args);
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
