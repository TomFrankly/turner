import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@notionhq/client';
import type { Book } from '@turner/core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { importBooks, type Settings } from '../scripts/import.ts';
import { publishPage } from '../src/pages/publish.ts';
import { block, notionApi, richText, row } from './notion-api.ts';

const schema = {
  Name: { name: 'Name', type: 'title' },
  Book: { name: 'Book', type: 'files' },
  Author: { name: 'Author', type: 'rich_text' },
  Year: { name: 'Year', type: 'number' },
  'Gutenberg ID': { name: 'Gutenberg ID', type: 'number' },
};

/** Long enough for several requests. */
const sample = (id = '7'): Book => ({
  meta: {
    title: `Tides ${id}`,
    author: 'A. Pilot',
    language: 'en',
    year: 1871,
    source: { name: 'Project Gutenberg', id, url: 'https://example.com' },
  },
  sections: Array.from({ length: 220 }, (_, i) => ({
    id: `c${i}`,
    kind: 'chapter',
    label: `${i + 1}`,
    blocks: [{ type: 'paragraph', inlines: [{ text: `The tide of day ${i} came in.` }] }],
  })),
});

let api: Awaited<ReturnType<typeof notionApi>>;
let pages: Parameters<typeof notionApi>[0];
let directory: string;
let lines: string[];

beforeEach(async () => {
  pages = {};
  lines = [];
  directory = mkdtempSync(join(tmpdir(), 'import-'));
  api = await notionApi(pages, { schema });
});
afterEach(() => {
  api.close();
  rmSync(directory, { recursive: true });
});

const client = () =>
  new Client({ auth: 'not-a-token', baseUrl: api.url, retry: { initialRetryDelayMs: 1 } });

function run(settings: Settings = {}, books = [sample()]) {
  const files = books.map((_, i) => join(directory, `${i}.json`));
  files.forEach((file, i) => writeFileSync(file, JSON.stringify(books[i])));
  const options = { dataSource: 'source', patience: 1, log: (line: string) => lines.push(line) };
  return importBooks(client(), files, { ...options, ...settings });
}

const writes = () => api.requests.filter((request) => /^(PATCH|POST) (?!.*query$)/.test(request));
const headings = (page: string) =>
  api
    .childrenOf(page)
    .filter(({ type }) => type === 'heading_1')
    .map((heading) => heading.heading_1.rich_text[0].plain_text);
const wholeBook = Array.from({ length: 220 }, (_, i) => `${i + 1}`);

function addRow(values: Record<string, unknown> = {}) {
  pages.mine = row('Tides 7');
  Object.assign(pages.mine!.properties, {
    Author: { type: 'rich_text', rich_text: [] },
    Year: { type: 'number', number: null },
    'Gutenberg ID': { type: 'number', number: 7 },
    ...values,
  });
}

it('makes a row, and does nothing the second time', async () => {
  expect(await run()).toBe(0);
  const [id] = Object.keys(pages);
  expect(headings(id!)).toEqual(wholeBook);
  expect(pages[id!]!.properties).toMatchObject({
    Name: { title: [{ text: { content: 'Tides 7' } }] },
    Author: { rich_text: [{ text: { content: 'A. Pilot' } }] },
    Year: { number: 1871 },
  });
  expect(pages[id!]!.properties.Book.files).toHaveLength(1);

  api.requests.length = 0;
  expect(await run()).toBe(0);
  expect(writes()).toEqual([]);
  expect(lines.at(-1)).toBe('1/1  Tides 7: was there already');
});

it('makes a list that starts later an ordinary one', async () => {
  const book = sample();
  const item = { blocks: [{ type: 'paragraph', inlines: [{ text: 'Rope' }] }] };
  book.sections[0]!.blocks.push({
    type: 'list',
    marker: 'number',
    start: 4,
    items: [item],
  } as never);
  expect(await run({}, [book])).toBe(0);
  const list = api
    .childrenOf(Object.keys(pages)[0]!)
    .find(({ type }) => type === 'numbered_list_item');
  expect(list!.numbered_list_item.rich_text[0].plain_text).toBe('Rope');
});

it('attaches the text so that the Worker has nothing left to do', async () => {
  await run();
  expect(await publishPage(client(), Object.keys(pages)[0]!, { book: 'Book' })).toBe('unchanged');
});

it('fills in only what a row leaves empty', async () => {
  addRow({ Author: { type: 'rich_text', rich_text: [richText('Someone')] } });
  pages.other = row('Other');
  api.setBody('mine', [block('paragraph', '')]);
  expect(await run()).toBe(0);
  expect(Object.keys(pages)).toEqual(['mine', 'other']);
  expect(headings('mine')).toEqual(wholeBook);
  expect(pages.mine!.properties.Author.rich_text[0].plain_text).toBe('Someone');
  expect(pages.mine!.properties.Year.number).toBe(1871);
  expect(api.requests.filter((request) => request.includes('other'))).toEqual([]);
});

it('says which books show their covers', async () => {
  api.close();
  api = await notionApi(pages, {
    schema: { ...schema, Display: { name: 'Display', type: 'select' } },
  });
  await run({ covers: ['8'] }, [sample('7'), sample('8')]);
  expect(Object.values(pages).map(({ properties }) => properties.Display.select.name)).toEqual([
    'Spine',
    'Cover',
  ]);
});

it('completes a book that was interrupted', async () => {
  api.fail({ request: /PATCH .*children/, status: 401, code: 'unauthorized', after: 1 });
  expect(await run({}, [sample('7'), sample('8')])).toBe(2);
  const [id] = Object.keys(pages);
  expect(headings(id!)).toHaveLength(100);
  expect(await run()).toBe(0);
  expect(Object.keys(pages)).toEqual([id]);
  expect(headings(id!)).toEqual(wholeBook);
  expect(lines.at(-1)).toContain('completed');
});

it.each([true, false])(
  'goes on after a failure without doubling (carried out: %s)',
  async (carriedOut) => {
    api.fail({
      request: /PATCH .*children/,
      status: 502,
      code: 'bad_gateway',
      carriedOut,
      after: 1,
    });
    api.throttle(2);
    expect(await run()).toBe(0);
    expect(headings(Object.keys(pages)[0]!)).toEqual(wholeBook);
  },
);

it('finds the row when only the answer to its creation was lost', async () => {
  api.fail({ request: /POST \/v1\/pages$/, status: 502, code: 'bad_gateway', carriedOut: true });
  expect(await run()).toBe(1);
  expect(await run()).toBe(0);
  expect(Object.keys(pages)).toHaveLength(1);
  expect(headings(Object.keys(pages)[0]!)).toEqual(wholeBook);
});

it('overwrites other content only when told to', async () => {
  addRow();
  api.setBody('mine', [block('paragraph', 'My own notes')]);
  expect(await run()).toBe(1);
  expect(lines.at(-1)).toContain('--replace');
  expect(writes()).toEqual([]);
  expect(await run({ replace: true })).toBe(0);
  expect(headings('mine')).toEqual(wholeBook);
  expect(api.childrenOf('mine')).toHaveLength(440);
});

it('never empties a page that has pages inside', async () => {
  addRow();
  api.setBody('mine', [block('child_page', { title: 'Inner' })]);
  expect(await run({ replace: true })).toBe(1);
  expect(writes()).toEqual([]);
});

it('leaves rows alone that it cannot tell apart', async () => {
  addRow();
  pages.twin = structuredClone(pages.mine!);
  expect(await run()).toBe(1);
  delete pages.twin;
  pages.mine!.properties['Gutenberg ID'].number = null;
  expect(await run()).toBe(1);
  expect(writes()).toEqual([]);
});

it('changes nothing in a dry run', async () => {
  addRow();
  expect(await run({ dryRun: true }, [sample('7'), sample('8')])).toBe(0);
  expect(writes()).toEqual([]);
  expect(lines[0]).toContain(
    'would write 440 blocks in 5 requests into its row, and fill in Author, Year',
  );
  expect(lines[1]).toContain('would make a row');
});

it('stops when the workspace can take no more blocks', async () => {
  api.fail({ request: /POST \/v1\/pages$/, status: 403, code: 'restricted_resource' });
  expect(await run({}, [sample('7'), sample('8')])).toBe(2);
  expect(pages).toEqual({});
});

it('takes the ID of a database, and needs a property for the Gutenberg ID', async () => {
  expect(await run({ dataSource: 'database' })).toBe(0);
  api.close();
  api = await notionApi(pages, { schema: { Name: schema.Name } });
  await expect(run()).rejects.toThrow('Gutenberg ID');
});
