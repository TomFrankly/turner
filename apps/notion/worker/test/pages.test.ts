import { Client, signWebhookPayload } from '@notionhq/client';
import { Worker } from '@notionhq/workers';
import type { Book as CoreBook } from '@turner/core';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { addPageBooks } from '../src/pages/index.ts';
import { publishPage } from '../src/pages/publish.ts';
import { readBlocks } from '../src/pages/read-blocks.ts';
import { toBook, type Book } from '../src/pages/to-book.ts';
import { bundleNotes, currentNotes } from '../scripts/bundle-notes.ts';
import { block, notionApi, richText, row } from './notion-api.ts';

type Api = Awaited<ReturnType<typeof notionApi>>;
let api: Api;
const client = () =>
  new Client({ auth: 'not-a-token', baseUrl: api.url, retry: { initialRetryDelayMs: 1 } });
const words = (value: unknown) =>
  [...JSON.stringify(value).matchAll(/"text":"([^"]*)"/g)].map((match) => match[1]).join('|');

afterEach(() => {
  api?.close();
  vi.unstubAllEnvs();
});

async function sectionsOf(blocks: ReturnType<typeof block>[], pageSize?: number) {
  api = await notionApi({}, { pageSize });
  api.setBody('page', blocks);
  const book: unknown = toBook(await readBlocks(client(), 'page'));
  return (book as CoreBook).sections;
}

it('uses the converter as it is now', async () => {
  // If this fails, run `npm run notes`.
  expect((await bundleNotes()) === currentNotes()).toBe(true);
});

it('describes books as the typesetter does', () => {
  expectTypeOf<CoreBook>().toExtend<Book>();
});

describe('reading a page', () => {
  it('follows cursors and nesting, in order, and waits when throttled', async () => {
    api = await notionApi({}, { pageSize: 2 });
    api.setBody('page', [
      block('paragraph', 'one'),
      block('toggle', 'two', [
        block('paragraph', 'three'),
        block('paragraph', 'four'),
        block('paragraph', 'five'),
      ]),
      block('paragraph', 'six'),
    ]);
    api.throttle(2);
    expect(words(toBook(await readBlocks(client(), 'page')).sections)).toBe(
      'one|two|three|four|five|six',
    );
  });

  it('leaves out what a reader of the page may not be allowed to see', async () => {
    const sections = await sectionsOf([
      block('paragraph', {
        rich_text: [
          richText('See '),
          {
            type: 'mention',
            mention: { type: 'page', page: { id: 'x' } },
            plain_text: 'Secret plan',
            annotations: {},
          },
        ],
      }),
      block('synced_block', { synced_from: { type: 'block_id', block_id: 'elsewhere' } }, [
        block('paragraph', 'copied'),
      ]),
      block('synced_block', { synced_from: null }, [block('paragraph', 'original')]),
      block('child_page', { title: 'Private page' }, [block('paragraph', 'inner')]),
    ]);
    expect(words(sections)).toBe('See a linked page|original');
    expect(api.requests).toHaveLength(2);
  });

  it('leaves out the titles of other pages from its own, and addresses that expire', async () => {
    const mention = {
      type: 'mention',
      mention: { type: 'page', page: { id: 'x' } },
      plain_text: 'Secret plan',
      annotations: {},
    };
    const page = row('');
    page.properties.Name.title = [richText('On '), mention];
    api = await notionApi({ page });
    api.setBody('page', [
      block('image', {
        type: 'file',
        file: { url: 'https://files.example/a.png?signature=x' },
        caption: [richText('Boats')],
      }),
      block('pdf', {
        type: 'file',
        file: { url: 'https://files.example/a.pdf?signature=x' },
        caption: [],
      }),
    ]);
    expect(await publishPage(client(), 'page', 'Book')).toBe('published');
    const { body } = api.uploads.get('upload-1')!;
    expect(JSON.parse(body).meta.title).toBe('On a linked page');
    expect(body).toContain('Boats');
    expect(body).not.toMatch(/Secret|signature/);
  });
});

describe('making chapters', () => {
  it('starts one at each of the largest headings in use', async () => {
    const long = 'Two boats waited for the tide. '.repeat(60);
    const sections = await sectionsOf([
      block('paragraph', 'Before'),
      block('heading_2', 'First'),
      block('heading_3', 'Within'),
      block('paragraph', long),
      block('heading_2', 'Second'),
      block('paragraph', long),
    ]);
    expect(sections.map(({ title, blocks }) => [title, blocks.map(({ type }) => type)])).toEqual([
      [undefined, ['paragraph']],
      ['First', ['heading', 'paragraph']],
      ['Second', ['paragraph']],
    ]);
    expect(sections[1]!.blocks[0]).toMatchObject({ level: 1 });
  });

  it('keeps a short page in one piece', async () => {
    const sections = await sectionsOf([
      block('heading_2', 'Attendees'),
      block('paragraph', 'Two'),
      block('heading_2', 'Actions'),
      block('to_do', { rich_text: [richText('Fuel')], checked: false }),
    ]);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.title).toBeUndefined();
    expect(words(sections)).toBe('Attendees|Two|Actions|Fuel');
  });

  it('gathers neighbouring items into lists, with what is nested in them', async () => {
    const item = (text: string, children?: ReturnType<typeof block>[]) =>
      block('numbered_list_item', text, children);
    const [section] = await sectionsOf([
      item('a', [block('to_do', { rich_text: [richText('done')], checked: true })]),
      item('b'),
      block('paragraph', 'x'),
      item('c'),
      block('bulleted_list_item', 'd'),
    ]);
    const lists = section!.blocks.filter((block) => block.type === 'list');
    expect(lists.map(({ marker, items }) => [marker, items.length])).toEqual([
      ['number', 2],
      ['number', 1],
      ['bullet', 1],
    ]);
    expect(lists[0]!.items[0]!.blocks[1]).toMatchObject({
      type: 'list',
      marker: 'todo',
      items: [{ checked: true }],
    });
  });

  it('keeps code, tables and callouts as they are', async () => {
    const [section] = await sectionsOf([
      block('code', { rich_text: [richText('if x:\n  "y"')], language: 'python', caption: [] }),
      block('table', { has_column_header: true, has_row_header: false }, [
        block('table_row', { cells: [[richText('Sheet')], []] }),
      ]),
      block('callout', { rich_text: [richText('Mind')], icon: { type: 'emoji', emoji: '✂️' } }),
    ]);
    expect(section!.blocks).toMatchObject([
      { type: 'code', text: 'if x:\n  "y"', language: 'python' },
      { type: 'table', rows: [[[{ text: 'Sheet' }], []]], headerRow: true },
      { type: 'callout', icon: '✂️' },
    ]);
  });

  it('sets quotes across changes of style, but leaves code alone', async () => {
    const text = [
      richText('She said "'),
      richText('no', { italic: true }),
      richText('" to Ann\'s\nplan '),
      richText('"x"', { code: true }),
    ];
    const [section] = await sectionsOf([block('paragraph', { rich_text: text })]);
    const runs = section!.blocks[0]!.type === 'paragraph' ? section!.blocks[0]!.inlines : [];
    expect(runs.map(({ text }) => text)).toEqual([
      'She said “',
      'no',
      '” to Ann’s',
      'plan ',
      '"x"',
    ]);
    expect(runs[1]!.styles).toEqual(['italic']);
    expect(runs[2]!.break).toBe(true);
  });
});

describe('publishing', () => {
  it('attaches the text, once for every change of it', async () => {
    const mine = {
      type: 'file',
      name: 'notes.pdf',
      file: { url: 'https://files.example/notes.pdf' },
    };
    const pages = { page: row('Brief', [mine]) };
    api = await notionApi(pages);
    const publish = () => publishPage(client(), 'page', 'Book');
    const names = () => pages.page.properties.Book.files.map(({ name }: { name: string }) => name);

    api.setBody('page', [block('paragraph', 'Three short words')]);
    expect(await publish()).toBe('published');
    expect(names()).toEqual(['notes.pdf', expect.stringMatching(/^page-[0-9a-f]{16}-3\.json$/)]);
    expect(JSON.parse(api.uploads.get('upload-1')!.body)).toMatchObject({
      meta: { title: 'Brief' },
      sections: [{}],
    });

    expect(await publish()).toBe('unchanged');
    api.setBody('page', [block('paragraph', 'Other')]);
    expect(await publish()).toBe('published');
    expect(names()).toHaveLength(2);
    expect(api.uploads.size).toBe(2);

    api.setBody('page', []);
    expect(await publish()).toBe('empty');
    expect(names()).toEqual(['notes.pdf']);
  });

  it('does not touch pages that did not ask for it', async () => {
    const { Book: _, ...properties } = row('Diary').properties;
    api = await notionApi({
      other: { ...row('Diary'), properties },
      loose: { ...row('Loose'), parent: { type: 'workspace', workspace: true } },
    });
    expect(await publishPage(client(), 'other', 'Book')).toBe('ignored');
    expect(await publishPage(client(), 'loose', 'Book')).toBe('ignored');
    expect(api.requests.every((request) => request.startsWith('GET /v1/pages/'))).toBe(true);
  });
});

describe('the Worker', () => {
  const secret = 'invented-verification-token';
  const worker = new Worker();
  addPageBooks(worker);

  async function deliver(body: object, signature?: string) {
    vi.stubEnv('NOTION_API_TOKEN', 'not-a-token');
    vi.stubEnv('NOTION_API_BASE_URL', api.url);
    vi.stubEnv('WEBHOOK_VERIFICATION_TOKEN', secret);
    const rawBody = JSON.stringify(body);
    const headers = {
      'x-notion-signature':
        signature ?? (await signWebhookPayload({ body: rawBody, verificationToken: secret })),
    };
    return worker.run(
      'pageChanged',
      [{ deliveryId: '1', method: 'POST', body, rawBody, headers }],
      {
        concreteOutput: true,
      },
    );
  }

  it('publishes on a signed event and refuses any other', async () => {
    api = await notionApi({ page: row('Brief') });
    api.setBody('page', [block('paragraph', 'Text')]);
    const event = { type: 'page.content_updated', entity: { id: 'page', type: 'page' } };
    await expect(deliver(event, 'sha256=00')).rejects.toThrow();
    expect(api.requests).toEqual([]);
    await deliver(event);
    expect(api.uploads.size).toBe(1);
  });
});
