import type {
  DataSourceQueryItem,
  DataSourceState,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';
import {
  createPage,
  type NotionPageData,
  type NotionPagePropertyValue,
  type NotionPagePropertyWrite,
  type NotionPagePropertyWrites,
} from '@notionhq/custom-blocks/pages';

/** Notion writes the same ID with and without hyphens. */
export const bare = (id: string): string => id.replaceAll('-', '').toLowerCase();

export class Refusal extends Error {
  /** Trying again will not help this viewer. */
  readonly isFinal: boolean;
  constructor(message: string, isFinal: boolean) {
    super(message);
    this.isFinal = isFinal;
  }
}

/** After these a request may have been carried out all the same. */
const unconfirmed = new Set([
  'request_timeout',
  'request_disposed',
  'create_page_failed',
  'update_page_failed',
  'previous_write_incomplete',
]);

/** @param what is made or changed, as in "The drawer" */
export function refusalOf(
  { code, message }: { code: string; message: string },
  what: string,
): Refusal {
  switch (code) {
    case 'grant_required':
      return new Refusal('This block has not been allowed to add or change these pages.', true);
    case 'permission_denied':
    case 'operation_not_allowed':
    case 'data_source_access_failed':
      return new Refusal('You can read these pages in Notion, but not add or change any.', true);
    case 'block_limit_reached':
      return new Refusal('This workspace has no room for more pages.', false);
    default:
      return unconfirmed.has(code)
        ? new Refusal(`${what} may not have been saved: Notion did not say. Look first.`, false)
        : new Refusal(message, false);
  }
}

/** Whether a data source has a column of this type for a key. Notion refuses values for others. */
export function hasColumn(binding: DataSourceState, key: string, type: string): boolean {
  if (binding.status !== 'success' || binding.type !== 'available') return false;
  return binding.getPropertyByKey(key)?.type === type;
}

/** A text as a value of a property, in the pieces that Notion takes. */
export function words(type: 'title' | 'rich_text', text: string): NotionPagePropertyWrite {
  const pieces = (text.match(/[\s\S]{1,1999}(?![\udc00-\udfff])/g) ?? []).map((content) => ({
    type: 'text',
    text: { content },
    plainText: content,
  }));
  return type === 'title' ? { type, title: pieces } : { type, richText: pieces };
}

/** The day it is where the reader is. */
export function today(now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** Adds a row. Columns that the data source does not have are left out. Rejects with a `Refusal`. */
export async function addRow(
  source: NotionDataSource,
  binding: DataSourceState,
  values: NotionPagePropertyWrites,
  what: string,
  icon: NotionPageData['icon'] = null,
): Promise<DataSourceQueryItem> {
  const properties = Object.fromEntries(
    Object.entries(values).filter(([key, { type }]) => hasColumn(binding, key, type)),
  );
  const made = await createPage({ parent: source, properties, ...(icon && { icon }) });
  if (made.status === 'error') throw refusalOf(made.error, what);
  const page = source.page(made.page.target.pageId);
  // Also says whether the reader may see all of the row.
  const read = await page.get();
  const data = read.status === 'success' ? read.data : asWritten(properties, binding, icon);
  return { page, data } as DataSourceQueryItem;
}

/** What is known of a row that Notion has made but does not give out yet. */
function asWritten(
  values: NotionPagePropertyWrites,
  binding: DataSourceState,
  icon: NotionPageData['icon'],
): NotionPageData {
  const empty = (key: string): NotionPagePropertyValue | null =>
    hasColumn(binding, key, 'rich_text')
      ? ({ id: key, type: 'rich_text', richText: [] } as NotionPagePropertyValue)
      : null;
  return {
    icon,
    cover: null,
    url: null,
    getPropertyByKey: (key: string) =>
      (values[key] as NotionPagePropertyValue | undefined) ?? empty(key),
  } as NotionPageData;
}

/** Rows that Notion has made and does not yet name in the answer to a query. Once it has, that answer alone counts. */
export class NewRows {
  readonly #rows = new Map<string, DataSourceQueryItem>();

  add(item: DataSourceQueryItem): void {
    this.#rows.set(bare(item.page.target.pageId), item);
  }

  /** A query's rows and those that are missing in it. */
  with(items: DataSourceQueryItem[]): DataSourceQueryItem[] {
    if (this.#rows.size === 0) return items;
    for (const { page } of items) this.#rows.delete(bare(page.target.pageId));
    return [...items, ...this.#rows.values()];
  }
}
