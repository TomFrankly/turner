import type { LaidOutBook } from '@octavo/core';

const DATABASE = 'turner';
const STORE = 'layouts';

interface Entry {
  key: string;
  layout: LaidOutBook;
}

/**
 * Remembers the most recent layout of each book. Storage may be missing, full or forbidden (private
 * windows), and then the book is simply set again: no failure here ever reaches the caller.
 */
export async function readCachedLayout(
  bookId: string,
  key: string,
): Promise<LaidOutBook | undefined> {
  try {
    const entry = await transact<Entry | undefined>('readonly', (store) => store.get(bookId));
    return entry?.key === key ? entry.layout : undefined;
  } catch {
    return undefined;
  }
}

export async function writeCachedLayout(
  bookId: string,
  key: string,
  layout: LaidOutBook,
): Promise<void> {
  try {
    await transact('readwrite', (store) => store.put({ key, layout } satisfies Entry, bookId));
  } catch {
    // See above.
  }
}

function transact<T>(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const transaction = database.transaction(STORE, mode);
      const request = act(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        database.close();
        resolve(request.result as T);
      };
      transaction.onabort = transaction.onerror = () => {
        database.close();
        reject(transaction.error);
      };
    };
  });
}

/** 64-bit FNV-1a. Tells versions of a file apart; not for security. Works on insecure origins too. */
export function fingerprint(...parts: string[]): string {
  let hash = 0xcbf29ce484222325n;
  // 32-bit halves keep the inner loop out of BigInt, which would take most of a second for a novel.
  let high = Number(hash >> 32n);
  let low = Number(hash & 0xffffffffn);
  for (const part of parts) {
    for (let i = 0; i <= part.length; i++) {
      // The position past the end mixes in a separator, so that ('ab', 'c') differs from ('a', 'bc').
      low = (low ^ (i < part.length ? part.charCodeAt(i) : 0x1f)) >>> 0;
      // Multiply by the FNV prime 2^40 + 0x1b3.
      const carry = low * 0x1b3;
      high = (Math.imul(high, 0x1b3) + Math.floor(carry / 2 ** 32) + (low << 8)) >>> 0;
      low = carry >>> 0;
    }
  }
  hash = (BigInt(high) << 32n) | BigInt(low);
  return hash.toString(16).padStart(16, '0');
}
