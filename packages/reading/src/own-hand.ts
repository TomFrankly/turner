import type { PersonalFont } from '@turner/typeset';

/** A typeface that the reader has brought along, such as their own handwriting. */
export type OwnHand = PersonalFont;

const DATABASE = 'turner-hand';
const STORE = 'fonts';
const KEY = 'own';

let hand: OwnHand | undefined;
let loading: Promise<void> | undefined;

/**
 * The reader's own typeface. It stays in this browser, and is sent nowhere. Where the browser keeps nothing, it lasts as
 * long as the page.
 */
export const ownHand = {
  /** Known once `load` has resolved. */
  get current(): OwnHand | undefined {
    return hand;
  },

  /** Never rejects. */
  load(): Promise<void> {
    return (loading ??= stored<OwnHand | undefined>('readonly', (store) => store.get(KEY)).then(
      (found) => void (hand ??= found),
      () => {},
    ));
  },

  /** Rejects with a message for the reader if the file is not a font that can be used. */
  async choose(file: File): Promise<OwnHand> {
    const [{ readPersonalFont }, data] = await Promise.all([
      import('@turner/typeset'),
      file.arrayBuffer(),
    ]);
    const chosen = (hand = readPersonalFont(data, file.name));
    await stored('readwrite', (store) => store.put(chosen, KEY)).catch(() => {});
    return chosen;
  },
};

function stored<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const transaction = database.transaction(STORE, mode);
      const request = use(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        database.close();
        resolve(request.result as T);
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error);
      };
    };
  });
}
