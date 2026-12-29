import { signWebhookPayload } from '@notionhq/client';
import { Worker } from '@notionhq/workers';
import {
  writeBatches,
  withEdits,
  type Book,
  type BookEdit,
  type EditBatch,
  type Inline,
} from '@turner/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addPageBooks } from '../src/pages/index.ts';
import { block, notionApi, richText, row } from './notion-api.ts';

type Row = ReturnType<typeof row>;
let api: Awaited<ReturnType<typeof notionApi>>;
let page: Row;

beforeEach(async () => {
  vi.stubEnv('WEBHOOK_VERIFICATION_TOKEN', 'secret');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  page = row('Minutes');
  page.properties.Edits = { type: 'rich_text', rich_text: [] };
  api = await notionApi({ page });
  vi.stubEnv('NOTION_API_TOKEN', 'not-a-token');
  vi.stubEnv('NOTION_API_BASE_URL', api.url);
});
afterEach(() => {
  api.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const worker = new Worker();
addPageBooks(worker);

/** Has the Worker hear of something, as Notion would tell it. */
async function hear(type = 'page.properties_updated') {
  const body = { type, entity: { id: 'page', type: 'page' } };
  const rawBody = JSON.stringify(body);
  const signature = await signWebhookPayload({ body: rawBody, verificationToken: 'secret' });
  const headers = { 'x-notion-signature': signature };
  await worker.run('pageChanged', [{ deliveryId: '1', method: 'POST', body, rawBody, headers }], {
    concreteOutput: true,
  });
}

const property = () =>
  page.properties.Edits.rich_text.map((item: { plain_text: string }) => item.plain_text).join('');
const leave = (...batches: EditBatch[]) => {
  page.properties.Edits.rich_text = writeBatches(batches)
    .match(/[\s\S]{1,2000}/g)!
    .map((text) => richText(text));
};
const published = (): Book => {
  const file = page.properties.Book.files.find(({ name }: { name: string }) => /json$/.test(name));
  return JSON.parse(api.uploads.get(file.file_upload.id)!.body);
};
const lines = () =>
  api
    .childrenOf('page')
    .map((value) =>
      value[value.type].rich_text.map((item: { plain_text: string }) => item.plain_text).join(''),
    );
const batch = (seq: number, edits: BookEdit[], client = 'a'): EditBatch => ({
  client,
  seq,
  at: new Date().toISOString(),
  edits,
});
const text = (words: string): Inline[] => [{ text: words }];
const change = (id: string, base: string, words: string): BookEdit => ({
  type: 'text',
  id,
  base: text(base),
  inlines: text(words),
});
const add = (id: string, after: string, words: string): BookEdit => ({
  type: 'insert',
  id: `new-${id}`,
  after,
  parent: null,
  kind: 'paragraph',
  inlines: text(words),
});
const writes = () => api.requests.filter((request) => !/^GET|file_uploads/.test(request));

/** Publishes a page of paragraphs. */
async function start(...texts: string[]): Promise<string[]> {
  api.setBody(
    'page',
    texts.map((words) => block('paragraph', words)),
  );
  await hear('page.created');
  return api.childrenOf('page').map(({ id }) => id);
}

it('carries edits into the page, publishes them, and clears them away', async () => {
  const [first] = await start('One', 'Two');
  const edits = [change(first!, 'One', 'One, "changed"'), add('1', first!, 'New')];
  const shown = withEdits(published(), [batch(1, edits)]);
  leave(batch(1, edits));
  await hear();
  expect(lines()).toEqual(['One, "changed"', 'New', 'Two']);
  expect(property()).toBe('');
  const book = published();
  expect(book.edits).toEqual({ done: { a: 1 }, made: { 'new-1': api.childrenOf('page')[1]!.id } });
  expect(book.sections[0]!.blocks).toHaveLength(shown.sections[0]!.blocks.length);

  // The block does not know yet that they have arrived, and leaves them again.
  leave(batch(1, edits), batch(2, [change('new-1', 'New', 'Newer')]));
  await hear();
  expect(lines()).toEqual(['One, "changed"', 'Newer', 'Two']);
});

it('ends: what the Worker writes makes no work for it', async () => {
  const [first] = await start('One');
  leave(batch(1, [change(first!, 'One', 'Two')]));
  await hear();
  api.requests.length = 0;
  await hear();
  await hear('page.content_updated');
  expect(writes()).toEqual([]);
  // One look at the page is enough to see that there is nothing to do.
  api.requests.length = 0;
  await hear();
  expect(api.requests).toEqual(['GET /v1/pages/page']);
});

it('does the same work once when events come together or twice', async () => {
  const [first] = await start('One');
  leave(batch(1, [change(first!, 'One', 'Two'), add('1', first!, 'New')]));
  await Promise.all([hear(), hear(), hear('page.content_updated')]);
  await hear();
  expect(lines()).toEqual(['Two', 'New']);
});

it('keeps what is written while it works', async () => {
  const [first] = await start('One');
  leave(batch(1, [change(first!, 'One', 'Two')]));
  const { get } = api.uploads;
  const later = batch(2, [change(first!, 'Two', 'Three')]);
  let isDone = false;
  // The Worker is uploading the book when the next edit arrives.
  api.uploads.get = (name) => {
    if (!isDone) leave(batch(1, [change(first!, 'One', 'Two')]), later);
    isDone = true;
    return get.call(api.uploads, name);
  };
  await hear();
  expect(lines()).toEqual(['Two']);
  expect(property()).toBe(writeBatches([later]));
  await hear();
  expect(lines()).toEqual(['Three']);
  expect(property()).toBe('');
});

it('comes through a failure of any request', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const patterns = [
    /^PATCH .*blocks\/[^/]+$/,
    /children$/,
    /^DELETE/,
    /file_uploads$/,
    /^PATCH .*pages/,
  ];
  for (const request of patterns)
    for (const carriedOut of [true, false]) {
      page.properties.Book.files = [];
      page.properties.Edits.rich_text = [];
      const [first, second] = await start('One', 'Two', 'Three');
      const own: BookEdit[] = [
        change(first!, 'One', 'One, changed'),
        add('1', first!, 'New'),
        { type: 'kind', id: second!, base: 'paragraph', kind: 'todo' },
      ];
      leave(batch(1, own));
      const method = request.source.includes('children') ? /^PATCH .*children$/ : request;
      api.fail({ request: method, status: 502, code: 'bad_gateway', carriedOut });
      await expect(hear()).rejects.toThrow();
      await hear();
      expect(lines(), `${request} ${carriedOut}`).toEqual(['One, changed', 'New', 'Two', 'Three']);
      expect(property()).toBe('');
    }
});

it('keeps both versions when the page was changed first', async () => {
  const [first] = await start('Agreed');
  api.childrenOf('page')[0]!.paragraph.rich_text = [richText('Agreed by all')];
  leave(batch(1, [change(first!, 'Agreed', 'Agreed, with thanks')]));
  await hear();
  expect(lines()).toEqual(['Agreed by all', 'Agreed, with thanks']);
});

it('leaves a locked page alone until it is unlocked', async () => {
  const [first] = await start('One');
  expect(JSON.stringify(published())).toContain('"editable":true');
  leave(batch(1, [change(first!, 'One', 'Two')]));
  page.is_locked = true;
  await hear();
  await hear('page.locked');
  expect(lines()).toEqual(['One']);
  expect(property()).not.toBe('');
  expect(JSON.stringify(published())).not.toContain('"editable":true');
  page.is_locked = false;
  await hear('page.unlocked');
  expect(lines()).toEqual(['Two']);
});

it('offers no editing without the property, and respects what others wrote in it', async () => {
  page.properties.Edits.rich_text = [richText('Do not touch')];
  await start('One');
  await hear();
  expect(property()).toBe('Do not touch');
  delete page.properties.Edits;
  await hear('page.content_updated');
  expect(JSON.stringify(published().sections)).not.toMatch(/editable|"id":"block/);
});

it('keeps a book that a reader has emptied', async () => {
  const [first] = await start('One');
  leave(batch(1, [{ type: 'delete', id: first!, base: text('One') }]));
  await hear();
  expect(lines()).toEqual([]);
  expect(published().edits?.done).toEqual({ a: 1 });
  leave(batch(2, [{ ...add('1', first!, 'Again') }]));
  await hear();
  expect(lines()).toEqual(['Again']);
});
