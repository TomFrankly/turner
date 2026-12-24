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
 * Keeps the addresses of the files of each row usable. Notion signs the address of an uploaded file anew on every read, and
 * each signature expires, so the same file has many addresses and none that lasts.
 */
export class RowFiles {
  #rows = new Map<string, { item: DataSourceQueryItem; files: RowFile[] }>();
  #pending = new Map<string, Promise<void>>();
  readonly #pick: (data: NotionPageData) => RowFile[];
  readonly #now: () => number;

  /** @param pick chooses the files of a row that matter, the main one first */
  constructor(pick: (data: NotionPageData) => RowFile[], now: () => number = Date.now) {
    this.#pick = pick;
    this.#now = now;
  }

  /** Takes in a new snapshot. An address is kept while it works, so that unchanged files are not loaded again. */
  update(items: Iterable<DataSourceQueryItem>): void {
    const previous = this.#rows;
    this.#rows = new Map();
    for (const item of items) {
      const id = item.page.target.pageId;
      const known = previous.get(id)?.files.filter((file) => this.#usable(file)) ?? [];
      const files = this.#pick(item.data);
      this.#rows.set(id, {
        item,
        files: files.map((file) => known.find((other) => sameFile(other, file)) ?? file),
      });
    }
  }

  /**
   * A file as last known; its address may have expired.
   * @param name the main file if left out
   */
  known(rowId: string, name?: string): RowFile | undefined {
    const files = this.#rows.get(rowId)?.files;
    return name === undefined ? files?.[0] : files?.find((file) => file.name === name);
  }

  all(rowId: string): RowFile[] {
    return [...(this.#rows.get(rowId)?.files ?? [])];
  }

  /**
   * A file with an address that can be loaded now, asking Notion for a new one if need be. One answer renews all the
   * files of the row.
   * @param failed an address that turned out not to work
   */
  async resolve(rowId: string, failed?: string, name?: string): Promise<RowFile | undefined> {
    const row = this.#rows.get(rowId);
    const file = this.known(rowId, name);
    if (!row || !file) return undefined;
    if (file.url !== failed && this.#usable(file)) return file;
    // Files elsewhere on the web have no expiry, and a new read would return the same address.
    if (file.expires === undefined) return undefined;
    let request = this.#pending.get(rowId);
    if (!request) {
      request = this.#refresh(rowId, row.item).finally(() => this.#pending.delete(rowId));
      this.#pending.set(rowId, request);
    }
    await request;
    const renewed = this.known(rowId, name);
    return renewed && renewed.url !== failed && this.#usable(renewed) ? renewed : undefined;
  }

  async #refresh(rowId: string, item: DataSourceQueryItem): Promise<void> {
    const result = await item.page.get();
    if (result.status === 'error') return;
    const row = this.#rows.get(rowId);
    if (row) row.files = this.#pick(result.data);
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
