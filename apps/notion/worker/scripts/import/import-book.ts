import { setTimeout as wait } from 'node:timers/promises';
import {
  isFullPage,
  isNotionClientError,
  type Client,
  type PageObjectResponse,
} from '@notionhq/client';
import type { Book } from '@turner/core';
import { bookToBlocks, type BlockRequest } from '@turner/notes';
import { publishPage } from '../../src/pages/publish.ts';
import { readBlocks, type BlockTree } from '../../src/pages/read-blocks.ts';
import { toBook } from '../../src/pages/to-book.ts';
import { Refusal } from './connection.ts';
import {
  asRead,
  batches,
  compare,
  countBlocks,
  plural,
  withoutStarts,
  type PageState,
} from './content.ts';
import {
  bookValues,
  identifier,
  onlyEmpty,
  titleOf,
  type Schema,
  type Values,
} from './properties.ts';

export interface Target {
  notion: Client;
  dataSource: string;
  schema: Schema;
}

export interface Options {
  /** Only looks. */
  dryRun?: boolean;
  /** Empties a page that has other content, which is otherwise left alone. */
  replace?: boolean;
  /** Gutenberg IDs of the books to show with their covers; the others show their spines. Left out, nothing is said. */
  covers?: readonly string[];
  /** Milliseconds before trying again after a failure. */
  patience?: number;
  /** Awaited before a page is written to, however often. */
  pace?: () => Promise<void>;
}

/** After this many failures in a row, writing a book is given up. */
export const attempts = 5;

/** Writes one book into its row, making the row if there is none. Returns what was done, for the log. */
export async function importBook(target: Target, book: Book, options: Options): Promise<string> {
  const { notion, dataSource, schema } = target;
  const blocks = checked(book);
  const size = `${countBlocks(blocks)} blocks in ${plural(batches(blocks).length, 'request')}`;
  const row = await findRow(target, book);
  const values = bookValues(book, schema, options.covers);
  const [first = [], ...rest] = batches(blocks);

  if (!row) {
    if (options.dryRun) return `would make a row with ${size}`;
    await options.pace?.();
    // The first blocks go with the page, so that there is no moment at which it is empty.
    const page = await notion.pages.create({
      parent: { type: 'data_source_id', data_source_id: dataSource },
      properties: values,
      children: first,
    } as Parameters<Client['pages']['create']>[0]);
    if (rest.length > 0) await write(notion, page.id, blocks, first.length, options);
    return `new row, ${size}${await finish(notion, page.id, blocks)}`;
  }

  const found = await readBlocks(notion, row.id);
  let state = compare(blocks, found);
  const replaces = state.kind === 'other';
  if (replaces) {
    if (!options.replace)
      throw new Refusal('its page has other content. It was left alone; --replace overwrites it');
    if (found.some(({ type }) => type === 'child_page' || type === 'child_database'))
      throw new Refusal('its page has pages or databases inside. Move them before replacing it');
  }
  const empty = onlyEmpty(values, row.properties);
  if (options.dryRun) return plan(state, blocks, Object.keys(empty), size);
  if (Object.keys(empty).length > 0 || state.kind !== 'complete') await options.pace?.();
  if (Object.keys(empty).length > 0)
    await notion.pages.update({ page_id: row.id, properties: empty } as Update);
  if (replaces) {
    await notion.pages.update({ page_id: row.id, erase_content: true });
    state = { kind: 'empty' };
  }
  if (state.kind !== 'complete')
    await write(notion, row.id, blocks, state.kind === 'partial' ? state.present : 0, options);
  const done = {
    complete: 'was there already',
    partial: `completed, ${size}`,
    empty: `written, ${size}`,
    other: '',
  }[state.kind];
  return done + (await finish(notion, row.id, blocks));
}

export type Update = Parameters<Client['pages']['update']>[0];

function plan(state: PageState, blocks: BlockRequest[], empty: string[], size: string): string {
  const filled = empty.length > 0 ? `, and fill in ${empty.join(', ')}` : '';
  switch (state.kind) {
    case 'complete':
      return `is there already${filled && `; would${filled.slice(5)}`}`;
    case 'partial':
      return `would add the last ${blocks.length - state.present} of ${blocks.length} blocks${filled}`;
    case 'empty':
      return `would write ${size} into its row${filled}`;
    case 'other':
      return `would replace the content of its page with ${size}${filled}`;
  }
}

/** The book's blocks, once it is certain that no word is lost in them. */
export function checked(book: Book): BlockRequest[] {
  const blocks = withoutStarts(bookToBlocks(book));
  const words = (value: unknown): string =>
    [...JSON.stringify(value).matchAll(/"text":"((?:[^"\\]|\\.)*)"/g)]
      .map(([, text]) => text)
      .join('')
      .replace(/[\s\u00a0]+/g, '');
  const back = toBook(asRead(blocks));
  if (words(back.sections) !== words(book.sections))
    throw new Refusal('its text would not come back from Notion unchanged');
  return blocks;
}

async function findRow(
  { notion, dataSource, schema }: Target,
  { meta }: Book,
): Promise<PageObjectResponse | undefined> {
  const id = Number(meta.source?.id);
  if (!Number.isInteger(id) || id <= 0) throw new Refusal('book.json has no Gutenberg ID');
  const query = async (filter: Values) => {
    const { results } = await notion.dataSources.query({
      data_source_id: dataSource,
      filter,
      page_size: 10,
    } as Parameters<Client['dataSources']['query']>[0]);
    return results.filter((page) => page.object === 'page' && isFullPage(page));
  };
  const rows = await query({ property: identifier, number: { equals: id } });
  if (rows.length > 1) throw new Refusal(`${rows.length} rows have the ${identifier} ${id}`);
  if (rows.length === 0) {
    const namesakes = await query({ property: titleOf(schema), title: { equals: meta.title } });
    if (namesakes.length > 0)
      throw new Refusal(
        `a row has this title without the ${identifier} ${id}. Enter it there first`,
      );
  }
  return rows[0] as PageObjectResponse | undefined;
}

/**
 * Adds the blocks from `at` on. When a request fails it is not known whether Notion carried it out, so the page is read
 * to see where to go on.
 */
async function write(
  notion: Client,
  page: string,
  blocks: BlockRequest[],
  at: number,
  { patience = 5000 }: Options,
): Promise<void> {
  let failures = 0;
  while (at < blocks.length) {
    const [batch] = batches(blocks.slice(at));
    try {
      await notion.blocks.children.append({ block_id: page, children: batch } as Parameters<
        Client['blocks']['children']['append']
      >[0]);
      at += batch!.length;
      failures = 0;
    } catch (error) {
      if (!isPassing(error) || ++failures === attempts) throw error;
      await wait(patience * failures);
      const state = compare(blocks, await readBlocks(notion, page));
      if (state.kind === 'other')
        throw new Refusal('its page was changed by someone else while it was written');
      at = state.kind === 'partial' ? state.present : state.kind === 'complete' ? blocks.length : 0;
    }
  }
}

/** Whether a failure says nothing about the request itself. */
export function isPassing(error: unknown): boolean {
  if (!isNotionClientError(error)) return error instanceof TypeError; // `fetch` failed.
  const status = 'status' in error ? Number(error.status) : 0;
  return error.code === 'notionhq_client_request_timeout' || status === 409 || status >= 500;
}

/** Makes sure that everything has arrived, and attaches the text for the block as the Worker would. */
async function finish(notion: Client, page: string, blocks: BlockRequest[]): Promise<string> {
  const found: BlockTree[] = await readBlocks(notion, page);
  if (compare(blocks, found).kind !== 'complete')
    throw new Refusal('its page does not have the whole text. Run the import again');
  const published = await publishPage(notion, page, { book: 'Book', edits: 'Edits' });
  const same =
    JSON.stringify(toBook(found).sections) === JSON.stringify(toBook(asRead(blocks)).sections);
  return (
    {
      published: ', text attached',
      unchanged: '',
      empty: '',
      ignored: ', no property for the text',
    }[published] +
    (same ? '' : ', but Notion changed its spacing, so verse and the like may look different')
  );
}
