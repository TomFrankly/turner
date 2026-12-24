import type { StyleOverrides } from '@octavo/typeset';
import type { LayoutSummary } from './folios.ts';

export interface OpenRequest {
  bookId: string;
  bookUrl: string;
  style: StyleOverrides;
}

/** Messages to the layout worker. Every one is answered by a `Reply` with the same id. */
export type Request =
  | { id: number; type: 'open'; request: OpenRequest }
  | { id: number; type: 'rasterize'; pageIndex: number; widthPx: number }
  | { id: number; type: 'read'; pageIndices: number[] };

export interface Results {
  open: LayoutSummary;
  rasterize: ImageBitmap;
  read: string[];
}

export type Reply =
  | { id: number; ok: true; result: Results[keyof Results] }
  | { id: number; ok: false; message: string };

/**
 * Id of a message the worker sends unasked, once it can hear. Its modules await WebAssembly as they load,
 * and anything posted before they finish may be lost.
 */
export const LISTENING = 0;
