import type { LayoutEngine } from './engine.ts';
import { LISTENING, type LayoutCalls, type Reply, type Request } from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

/** Long enough to waste little on pauses, short enough that a page wanted now is not kept waiting. */
const SLICE = 16;

try {
  const { LayoutEngine } = await import('./engine.ts');
  listen(new LayoutEngine(SLICE));
  send({ id: LISTENING, result: undefined });
} catch (error) {
  send({ id: LISTENING, error: describe(error) });
}

function listen(engine: LayoutEngine): void {
  self.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
    const { id, method, args } = data;
    try {
      const call = engine[method] as (...args: unknown[]) => ReturnType<LayoutCalls[typeof method]>;
      const result = await call.apply(engine, args);
      send({ id, result }, result instanceof ImageBitmap ? [result] : []);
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
