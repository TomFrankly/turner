import type { DataSourceQueryItem } from '@notionhq/custom-blocks/data-sources';
import type { NotionPageData } from '@notionhq/custom-blocks/pages';

/** A file as Notion describes it. Uploads have signed URLs that stop working at `expires`. */
export interface RowFile {
  url: string;
  name?: string;
  /** Milliseconds since the epoch. */
  expires?: number;
}

/** A URL this close to its expiry is not worth starting a download with, milliseconds. */
const margin = 60_000;

/**
 * Keeps the addresses of one file per row usable. Notion signs the address of an uploaded file anew on every read, and
 * each signature expires, so the same file has many addresses and none that lasts.
 */
export class RowFiles {
  #rows = new Map<string, { item: DataSourceQueryItem; file?: RowFile }>();
  #pending = new Map<string, Promise<RowFile | undefined>>();
  readonly #pick: (data: NotionPageData) => RowFile | undefined;
  readonly #now: () => number;

  /** @param pick chooses the file of a row */
  constructor(pick: (data: NotionPageData) => RowFile | undefined, now: () => number = Date.now) {
    this.#pick = pick;
    this.#now = now;
  }

  /** Takes in a new snapshot. An address is kept while it works, so that unchanged files are not loaded again. */
  update(items: Iterable<DataSourceQueryItem>): void {
    const previous = this.#rows;
    this.#rows = new Map();
    for (const item of items) {
      const id = item.page.target.pageId;
      const known = previous.get(id)?.file;
      const file = this.#pick(item.data);
      const keep = known && file && sameFile(known, file) && this.#usable(known);
      this.#rows.set(id, { item, file: keep ? known : file });
    }
  }

  /** The file as last known; its address may have expired. */
  known(rowId: string): RowFile | undefined {
    return this.#rows.get(rowId)?.file;
  }

  /**
   * The file with an address that can be loaded now, asking Notion for a new one if need be.
   * @param failed an address that turned out not to work
   */
  async resolve(rowId: string, failed?: string): Promise<RowFile | undefined> {
    const row = this.#rows.get(rowId);
    if (!row?.file) return undefined;
    if (row.file.url !== failed && this.#usable(row.file)) return row.file;
    // Files elsewhere on the web have no expiry, and a new read would return the same address.
    if (row.file.expires === undefined) return undefined;
    let request = this.#pending.get(rowId);
    if (!request) {
      request = this.#refresh(rowId, row.item).finally(() => this.#pending.delete(rowId));
      this.#pending.set(rowId, request);
    }
    const file = await request;
    return file?.url === failed ? undefined : file;
  }

  async #refresh(rowId: string, item: DataSourceQueryItem): Promise<RowFile | undefined> {
    const result = await item.page.get();
    if (result.status === 'error') return undefined;
    const file = this.#pick(result.data);
    const row = this.#rows.get(rowId);
    if (row) row.file = file;
    return file;
  }

  #usable(file: RowFile): boolean {
    return file.expires === undefined || file.expires - margin > this.#now();
  }
}

/** The signature is in the query string; the path names the file. */
function sameFile(a: RowFile, b: RowFile): boolean {
  if (a.expires === undefined || b.expires === undefined) return a.url === b.url;
  return a.url.split('?')[0] === b.url.split('?')[0];
}
