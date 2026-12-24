import type { LaidOutBook, Page } from '@turner/core';
import type { Steps } from '@turner/typeset';

const DATABASE = 'turner';
const HEADS = 'layout-heads';
const LEAVES = 'layout-pages';
/** Pages copied into or out of storage at a time; a whole novel would hold up its thread for 50 ms. */
const CHUNK = 12;
/** Settings of one book that are remembered, and layouts altogether. */
const PER_BOOK = 4;
const IN_ALL = 24;

interface Head {
  bookId: string;
  key: string;
  used: number;
  chunks: number;
  layout: Omit<LaidOutBook, 'pages'>;
}

/**
 * Remembers recent layouts, a few settings for each book. Storage may be missing, full or forbidden
 * (private windows, sandboxed frames), and then the book is simply set again: no failure here ever
 * reaches the caller.
 */
export async function readCachedLayout(
  bookId: string,
  key: string,
): Promise<LaidOutBook | undefined> {
  try {
    return await withDatabase(async (database) => {
      const id = `${bookId}/${key}`;
      const heads = database.transaction(HEADS, 'readwrite').objectStore(HEADS);
      const head = await answer<Head | undefined>(heads.get(id));
      if (!head) return undefined;
      heads.put({ ...head, used: Date.now() } satisfies Head, id);
      const pages: Page[] = [];
      for (let chunk = 0; chunk < head.chunks; chunk++) {
        const store = database.transaction(LEAVES).objectStore(LEAVES);
        const some = await answer<Page[] | undefined>(store.get([id, chunk]));
        if (!some) return undefined;
        for (const page of some) pages.push(page);
      }
      return { ...head.layout, pages };
    });
  } catch {
    return undefined;
  }
}

export async function writeCachedLayout(
  bookId: string,
  key: string,
  { pages, ...layout }: LaidOutBook,
): Promise<void> {
  try {
    await withDatabase(async (database) => {
      const id = `${bookId}/${key}`;
      const chunks = Math.ceil(pages.length / CHUNK);
      for (let chunk = 0; chunk < chunks; chunk++) {
        const store = database.transaction(LEAVES, 'readwrite').objectStore(LEAVES);
        await answer(store.put(pages.slice(chunk * CHUNK, (chunk + 1) * CHUNK), [id, chunk]));
        await new Promise((resolve) => setTimeout(resolve));
      }
      // The head goes last: without it, pages of an interrupted write are never read.
      const heads = database.transaction(HEADS, 'readwrite').objectStore(HEADS);
      await answer(heads.put({ bookId, key, used: Date.now(), chunks, layout } satisfies Head, id));
      await forgetOldest(database);
    });
  } catch {
    // See above.
  }
}

async function forgetOldest(database: IDBDatabase): Promise<void> {
  const transaction = database.transaction([HEADS, LEAVES], 'readwrite');
  const store = transaction.objectStore(HEADS);
  const heads = await answer<Head[]>(store.getAll());
  const kept = new Map<string, number>();
  let all = 0;
  for (const { bookId, key } of heads.sort((a, b) => b.used - a.used)) {
    const count = (kept.get(bookId) ?? 0) + 1;
    kept.set(bookId, count);
    if (count <= PER_BOOK && ++all <= IN_ALL) continue;
    const id = `${bookId}/${key}`;
    store.delete(id);
    transaction.objectStore(LEAVES).delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
  }
}

async function withDatabase<T>(act: (database: IDBDatabase) => Promise<T>): Promise<T> {
  const opening = indexedDB.open(DATABASE, 2);
  opening.onupgradeneeded = () => {
    const { result } = opening;
    for (const name of [...result.objectStoreNames]) result.deleteObjectStore(name);
    result.createObjectStore(HEADS);
    result.createObjectStore(LEAVES);
  };
  const database = await answer(opening);
  try {
    return await act(database);
  } finally {
    database.close();
  }
}

function answer<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** 64-bit FNV-1a. Tells versions of a file apart; not for security. Works on insecure origins too. */
export function* fingerprint(...parts: string[]): Steps<string> {
  // 32-bit halves keep the inner loop out of BigInt, which would take most of a second for a novel.
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (const part of parts) {
    for (let i = 0; i <= part.length; i++) {
      if ((i & 0x3fff) === 0x3fff) yield;
      // The position past the end mixes in a separator, so that ('ab', 'c') differs from ('a', 'bc').
      low = (low ^ (i < part.length ? part.charCodeAt(i) : 0x1f)) >>> 0;
      // Multiply by the FNV prime 2^40 + 0x1b3.
      const carry = low * 0x1b3;
      high = (Math.imul(high, 0x1b3) + Math.floor(carry / 2 ** 32) + (low << 8)) >>> 0;
      low = carry >>> 0;
    }
  }
  return [high, low].map((half) => half.toString(16).padStart(8, '0')).join('');
}
