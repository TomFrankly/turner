import type { LayoutEngine } from './engine.ts';
import {
  LISTENING,
  type LayoutCalls,
  type PictureReply,
  type PictureRequest,
  type Reply,
  type Request,
} from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

/** Long enough to waste little on pauses, short enough that a page wanted now is not kept waiting. */
const SLICE = 16;

/** Pictures the page has been asked for. */
const awaited = new Map<number, (image: PictureReply['image']) => void>();
let lastPicture = 0;

try {
  const { LayoutEngine } = await import('./engine.ts');
  listen(new LayoutEngine(SLICE, askForPicture));
  send({ id: LISTENING, result: undefined });
} catch (error) {
  send({ id: LISTENING, error: describe(error) });
}

async function askForPicture(layout: number, src: string): Promise<Blob | ImageBitmap> {
  const picture = ++lastPicture;
  const image = await new Promise<PictureReply['image']>((resolve) => {
    awaited.set(picture, resolve);
    self.postMessage({ picture, layout, src } satisfies PictureRequest);
  });
  if (!image) throw new Error('A picture could not be loaded.');
  return image;
}

function listen(engine: LayoutEngine): void {
  self.addEventListener('message', async ({ data }: MessageEvent<Request | PictureReply>) => {
    if ('picture' in data) {
      awaited.get(data.picture)?.(data.image);
      awaited.delete(data.picture);
      return;
    }
    const { id, method, args } = data;
    try {
      const call = engine[method] as (...args: unknown[]) => ReturnType<LayoutCalls[typeof method]>;
      const result = await call.apply(engine, args);
      const image = result && 'image' in result ? result.image : result;
      send({ id, result }, image instanceof ImageBitmap ? [image] : []);
    } catch (error) {
      send({ id, error: describe(error) });
    }
  });
}

function send(reply: Reply, transfer: Transferable[] = []): void {
  self.postMessage(reply, transfer);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
