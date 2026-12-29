import { setTimeout as wait } from 'node:timers/promises';
import { isFullPage, type Client, type PageObjectResponse } from '@notionhq/client';
import type { BlockRequest } from '@turner/notes';
import { publishPage } from '../../src/pages/publish.ts';
import { readBlocks, type BlockTree } from '../../src/pages/read-blocks.ts';
import { Refusal, type Source } from './connection.ts';
import { batches, countBlocks, gaps, plural, shallow } from './content.ts';
import { attempts, isPassing, type Update } from './import-book.ts';
import type { NoteFile, TagFile } from './note-files.ts';
import { onlyEmpty, titleOf, type Values } from './properties.ts';

export interface Cabinet {
  notion: Client;
  notes: Source;
  tags: Source;
}

export interface NoteOptions {
  /** Only looks. */
  dryRun?: boolean;
  /** Empties a page that has other content, which is otherwise left alone. */
  replace?: boolean;
  /** Milliseconds before trying again after a failure. */
  patience?: number;
  /** Awaited before a page is written to, however often. */
  pace?: () => Promise<void>;
}

type Creation = Parameters<Client['pages']['create']>[0];

const text = (content: string) => [{ type: 'text', text: { content } }];
const emoji = (icon?: string) => (icon ? { icon: { type: 'emoji', emoji: icon } } : {});

/** The properties that are filled in besides the title. */
export const noteProperties = { tags: 'Tags', date: 'Date', book: 'Book' } as const;
export const colourProperty = 'Colour';

/** Makes the tag's page if there is none. Without an ID, it would be made. */
export async function importTag(
  { notion, tags }: Cabinet,
  tag: TagFile,
  { dryRun, pace }: NoteOptions,
): Promise<{ id?: string; done: string }> {
  const values: Values = { [titleOf(tags.schema)]: { title: text(tag.title) } };
  if (tag.color && tags.schema[colourProperty]?.type === 'rich_text')
    values[colourProperty] = { rich_text: text(tag.color) };
  const rows = await named(notion, tags, tag.title);
  if (rows.length > 1) throw new Refusal(`${rows.length} tags have this title`);
  const [row] = rows;
  if (row)
    return { id: row.id, done: await fillIn(notion, row, values, tag.icon, { dryRun, pace }) };
  if (dryRun) return { done: 'would make its page' };
  await pace?.();
  const page = await notion.pages.create({
    parent: { type: 'data_source_id', data_source_id: tags.id },
    properties: values,
    ...emoji(tag.icon),
  } as Creation);
  return { id: page.id, done: 'new page' };
}

/** Writes a note into its page, making the page if there is none. Returns what was done, for the log. */
export async function importNote(
  { notion, notes }: Cabinet,
  note: NoteFile,
  tagIds: ReadonlyMap<string, string>,
  options: NoteOptions,
): Promise<string> {
  const { blocks } = note;
  const size = sizeOf(note);
  const relation = note.tags.flatMap((title) => {
    const id = tagIds.get(title);
    return id ? [{ id }] : [];
  });
  const values: Values = {
    [titleOf(notes.schema)]: { title: text(note.title) },
    ...(relation.length > 0 && { [noteProperties.tags]: { relation } }),
    ...(note.date &&
      notes.schema[noteProperties.date]?.type === 'date' && {
        [noteProperties.date]: { date: { start: note.date } },
      }),
  };
  const row = await findNote(notion, notes, note);

  if (!row) {
    if (options.dryRun) return `would make a page with ${size}`;
    await options.pace?.();
    // The first blocks go with the page, so that there is no moment at which it is empty.
    const [first = []] = batches(shallow(blocks));
    const page = await notion.pages.create({
      parent: { type: 'data_source_id', data_source_id: notes.id },
      properties: values,
      children: first,
      ...emoji(note.icon),
    } as Creation);
    if (countBlocks(first) < countBlocks(blocks)) await complete(notion, page.id, blocks, options);
    return `new page, ${size}${await attach(notion, page.id)}`;
  }

  const found = await readBlocks(notion, row.id);
  const missing = gaps(row.id, blocks, found);
  if (!missing) {
    if (!options.replace)
      throw new Refusal('its page has other content. It was left alone; --replace overwrites it');
    if (hasPages(found))
      throw new Refusal('its page has pages or databases inside. Move them before replacing it');
  }
  const count = missing?.reduce((sum, gap) => sum + countBlocks(gap.blocks), 0) ?? 0;
  const filled = await fillIn(notion, row, values, note.icon, options);
  if (options.dryRun) {
    if (!missing) return `would replace the content of its page with ${size}; ${filled}`;
    return count > 0 ? `would add ${plural(count, 'block')}; ${filled}` : filled;
  }
  if (!missing || count > 0 || lacksBook(row)) await options.pace?.();
  if (!missing) await notion.pages.update({ page_id: row.id, erase_content: true });
  if (!missing || count > 0) await complete(notion, row.id, blocks, options);
  const done = !missing ? `replaced, ${size}` : count > 0 ? `added ${plural(count, 'block')}` : '';
  return [done, filled].filter(Boolean).join('; ') + (await attach(notion, row.id));
}

/** Whether the text is still to be attached. */
const lacksBook = ({ properties }: PageObjectResponse): boolean => {
  const book = properties[noteProperties.book];
  return book?.type === 'files' && book.files.length === 0;
};

export const sizeOf = ({ blocks }: NoteFile): string => plural(countBlocks(blocks), 'block');

const hasPages = (blocks: readonly BlockTree[]): boolean =>
  blocks.some(
    ({ type, children }) =>
      type === 'child_page' || type === 'child_database' || hasPages(children),
  );

/** Fills in what a page leaves empty, its icon included. */
async function fillIn(
  notion: Client,
  row: PageObjectResponse,
  values: Values,
  icon: string | undefined,
  { dryRun, pace }: NoteOptions,
): Promise<string> {
  const properties = onlyEmpty(values, row.properties);
  const names = Object.keys(properties);
  const missing = row.icon ? {} : emoji(icon);
  if ('icon' in missing) names.push('its icon');
  if (names.length === 0) return 'is there already';
  if (dryRun) return `would fill in ${names.join(', ')}`;
  await pace?.();
  await notion.pages.update({ page_id: row.id, properties, ...missing } as Update);
  return `filled in ${names.join(', ')}`;
}

async function named(
  notion: Client,
  { id, schema }: Source,
  title: string,
): Promise<PageObjectResponse[]> {
  const { results } = await notion.dataSources.query({
    data_source_id: id,
    filter: { property: titleOf(schema), title: { equals: title } },
    page_size: 100,
  } as Parameters<Client['dataSources']['query']>[0]);
  return results.filter(
    (page) => page.object === 'page' && isFullPage(page),
  ) as PageObjectResponse[];
}

/** Notes may share a title, as those of a weekly meeting do, and are then told apart by their dates. */
async function findNote(
  notion: Client,
  notes: Source,
  { title, date }: NoteFile,
): Promise<PageObjectResponse | undefined> {
  const rows = await named(notion, notes, title);
  const dateOf = (row: PageObjectResponse): string | undefined => {
    const property = row.properties[noteProperties.date];
    return property?.type === 'date' ? property.date?.start.slice(0, 10) : undefined;
  };
  const same = rows.filter((row) => dateOf(row) === date);
  const candidates = same.length > 0 ? same : date ? rows.filter((row) => !dateOf(row)) : rows;
  if (candidates.length > 1) throw new Refusal(`${candidates.length} pages have this title`);
  return candidates[0];
}

/**
 * Adds what the page lacks until nothing does. It is read before each round: blocks deep inside others can only be
 * added once those have IDs, and after a failure nobody knows whether Notion did what it was asked.
 */
async function complete(
  notion: Client,
  page: string,
  blocks: readonly BlockRequest[],
  { patience = 5000 }: NoteOptions,
): Promise<void> {
  let failures = 0;
  let before = Infinity;
  for (;;) {
    const missing = gaps(page, blocks, await readBlocks(notion, page));
    if (missing?.length === 0) return;
    const count = missing?.reduce((sum, gap) => sum + countBlocks(gap.blocks), 0) ?? Infinity;
    if (!missing || (failures === 0 && count >= before))
      throw new Refusal('its page does not have what was written to it');
    before = count;
    try {
      for (const { parent, blocks } of missing) {
        for (const children of batches(shallow(blocks))) {
          await notion.blocks.children.append({ block_id: parent, children } as Parameters<
            Client['blocks']['children']['append']
          >[0]);
          failures = 0;
        }
      }
    } catch (error) {
      if (!isPassing(error) || ++failures === attempts) throw error;
      await wait(patience * failures);
    }
  }
}

/** Attaches the text for the block as the Worker would. */
async function attach(notion: Client, page: string): Promise<string> {
  const published = await publishPage(notion, page, { book: noteProperties.book, edits: 'Edits' });
  return {
    published: ', text attached',
    unchanged: '',
    empty: '',
    ignored: ', no property for the text',
  }[published];
}
