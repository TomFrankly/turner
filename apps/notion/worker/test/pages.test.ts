import { Client, signWebhookPayload } from '@notionhq/client';
import { Worker } from '@notionhq/workers';
import type { Book as CoreBook } from '@turner/core';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { addPageBooks } from '../src/pages/index.ts';
import { imageType } from '../src/pages/image-type.ts';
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
  vi.restoreAllMocks();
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
    expect(await publishPage(client(), 'page', { book: 'Book' })).toBe('published');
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
    const publish = () => publishPage(client(), 'page', { book: 'Book' });
    const names = () => pages.page.properties.Book.files.map(({ name }: { name: string }) => name);

    api.setBody('page', [block('paragraph', 'Three short words')]);
    expect(await publish()).toBe('published');
    expect(names()).toEqual(['notes.pdf', expect.stringMatching(/^page-[0-9a-f]{16}-9\.json$/)]);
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
    expect(await publishPage(client(), 'other', { book: 'Book' })).toBe('ignored');
    expect(await publishPage(client(), 'loose', { book: 'Book' })).toBe('ignored');
    expect(api.requests.every((request) => request.startsWith('GET /v1/pages/'))).toBe(true);
  });
});

describe('images', () => {
  /** The header of a picture; `mark` makes it one of its own. */
  const png = (width: number, height: number, mark = '') => {
    const data = Buffer.alloc(33);
    data.write('\x89PNG\r\n\x1a\n', 'latin1');
    data.writeUInt32BE(width, 16);
    data.writeUInt32BE(height, 20);
    return Buffer.concat([data, Buffer.from(mark)]);
  };
  const uploaded = (name: string, caption = '') =>
    block('image', {
      type: 'file',
      file: { url: `${api.url}/files/${name}?signature=${Math.random()}` },
      caption: caption ? [richText(caption)] : [],
    });
  const publish = () => publishPage(client(), 'page', { book: 'Book' });

  async function open(files: ReturnType<typeof row>[] = []) {
    const page = row('Regatta', files);
    api = await notionApi({ page });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const attached = () => page.properties.Book.files as { name: string; type: string }[];
    return {
      attached,
      images: () => attached().filter(({ name }) => name.startsWith('page-image-')),
      book: (): CoreBook => JSON.parse([...api.uploads.values()].at(-1)!.body),
      fetched: () => api.requests.filter((request) => request.startsWith('GET /files/')),
    };
  }

  it('are attached beside the book, which knows them by name', async () => {
    const page = await open();
    api.files.set('a.png', png(640, 480));
    api.setBody('page', [
      block('paragraph', 'Start'),
      block('toggle', 'More', [uploaded('a.png', 'Boats')]),
      uploaded('a.png'),
    ]);
    expect(await publish()).toBe('published');
    const [image, ...rest] = page.images();
    expect(rest).toEqual([]);
    expect(image!.name).toMatch(/^page-image-[0-9a-f]{32}\.png$/);
    expect(api.uploads.get('upload-1')!.data).toEqual(png(640, 480));
    const pictures = page.book().sections[0]!.blocks.filter(({ type }) => type === 'image');
    expect(pictures).toHaveLength(2);
    expect(pictures[0]).toMatchObject({ src: image!.name, width: 640, height: 480 });
    expect(JSON.stringify(page.book())).not.toMatch(/https?:|signature/);

    // Notion signs every address anew, which is no change.
    api.setBody('page', [
      block('paragraph', 'Start'),
      block('toggle', 'More', [uploaded('a.png', 'Boats')]),
      uploaded('a.png'),
    ]);
    expect(await publish()).toBe('unchanged');
    expect(api.uploads.size).toBe(2);
  });

  it('go when the page no longer has them, and nothing else does', async () => {
    const hash = '0'.repeat(32);
    const theirs = [
      { type: 'file', name: 'page-image-mine.png', file: { url: 'https://files.example/1' } },
      { type: 'file', name: 'image.png', file: { url: 'https://files.example/2' } },
      {
        type: 'external',
        name: `page-image-${hash}.png`,
        external: { url: 'https://elsewhere.example/3' },
      },
    ];
    const page = await open([...theirs]);
    api.files.set('a.png', png(4, 3, 'a'));
    api.files.set('b.png', png(4, 3, 'b'));
    api.setBody('page', [uploaded('a.png'), uploaded('b.png')]);
    await publish();
    const [, second] = page.images().filter(({ type }) => type === 'file_upload');
    api.setBody('page', [uploaded('b.png')]);
    expect(await publish()).toBe('published');
    // The one that stays is not uploaded again.
    expect(api.uploads.size).toBe(4);
    expect(page.attached()).toEqual([
      ...theirs,
      expect.objectContaining({ name: expect.stringMatching(/\.json$/) }),
      expect.objectContaining({ name: second!.name }),
    ]);
    api.setBody('page', []);
    expect(await publish()).toBe('empty');
    expect(page.attached()).toEqual(theirs);
  });

  it('keeps files that people add while the page is being read', async () => {
    const page = await open();
    api.files.set('a.png', png(4, 3));
    api.setBody('page', [uploaded('a.png')]);
    const added = { type: 'file', name: 'late.pdf', file: { url: 'https://files.example/late' } };
    const get = api.files.get.bind(api.files);
    api.files.get = (name) => {
      page.attached().push(added);
      return get(name);
    };
    await publish();
    expect(page.attached()[0]).toEqual(added);
    expect(page.attached()).toHaveLength(3);
  });

  it('are fetched only if they were uploaded to this page', async () => {
    const page = await open();
    for (const name of ['linked.png', 'copied.png', 'inner.png'])
      api.files.set(name, png(4, 3, name));
    const external = { type: 'external', external: { url: `${api.url}/files/linked.png` } };
    api.setBody('page', [
      block('image', { ...external, caption: [richText('Linked')] }),
      block('synced_block', { synced_from: { type: 'block_id', block_id: 'x' } }, [
        uploaded('copied.png', 'Copied'),
      ]),
      block('child_page', { title: 'Private' }, [uploaded('inner.png', 'Inner')]),
    ]);
    expect(await publish()).toBe('published');
    expect(page.fetched()).toEqual([]);
    expect(page.images()).toEqual([]);
    expect(words(page.book().sections)).toBe('Image: |Linked');
  });

  it('give way to their captions when they cannot be copied', async () => {
    const page = await open();
    api.files.set('page.html', Buffer.from('<!doctype html>'));
    api.files.set('huge.png', Buffer.concat([png(4, 3), Buffer.alloc(5 * 1024 * 1024)]));
    api.files.set('bomb.png', png(30_000, 30_000));
    api.setBody('page', [
      uploaded('gone.png', 'Gone'),
      uploaded('page.html', 'Not one'),
      uploaded('huge.png', 'Huge'),
      uploaded('bomb.png', 'Bomb'),
      block('paragraph', 'The rest'),
    ]);
    expect(await publish()).toBe('published');
    expect(page.images()).toEqual([]);
    const text = words(page.book().sections);
    for (const caption of ['Gone', 'Not one', 'Huge', 'Bomb', 'The rest'])
      expect(text).toContain(caption);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('signature');
  });

  it('are limited in number, together with the files of others', async () => {
    const theirs = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        type: 'file',
        name: `${i}.pdf`,
        file: { url: 'https://files.example/x' },
      }));
    for (const [count, expected] of [
      [0, 20],
      [10, 14],
      [30, 0],
    ] as const) {
      const page = await open(theirs(count));
      const names = Array.from({ length: 22 }, (_, i) => `${i}.png`);
      for (const name of names) api.files.set(name, png(4, 3, name));
      api.setBody('page', [
        block('paragraph', 'Text'),
        ...names.map((name) => uploaded(name, name)),
      ]);
      expect(await publish()).toBe('published');
      expect(page.images()).toHaveLength(expected);
      expect(page.attached()).toHaveLength(count + expected + 1);
      expect(page.fetched()).toHaveLength(expected);
      expect(await publish()).toBe('unchanged');
      api.close();
    }
  });

  it('are recognised by their first bytes', () => {
    const bytes = (...parts: (string | number[])[]) =>
      Buffer.concat(
        parts.map((part) =>
          typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part),
        ),
      );
    const frame = [0xff, 0xc2, 0, 11, 8, 1, 224, 2, 128, 1, 0, 0, 0, 0];
    const size = { width: 640, height: 480 };
    const jfif = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0];
    expect(imageType(bytes(jfif, frame))).toEqual({ extension: 'jpg', mime: 'image/jpeg', size });
    const exif = bytes([0xff, 0xd8, 0xff, 0xe1, 0, 8], 'Exif\0\0', frame);
    expect(imageType(exif)).toEqual({ extension: 'jpg', mime: 'image/jpeg', size: undefined });
    expect(imageType(bytes('GIF89a', [128, 2, 224, 1]))!.size).toEqual(size);
    const riff = (kind: string, body: number[]) => bytes('RIFF\0\0\0\0WEBP', kind, body);
    const lossy = [0, 0, 0, 0, 0, 0, 0, 0x9d, 1, 0x2a, 128, 2, 224, 1];
    expect(imageType(riff('VP8 ', lossy))!.size).toEqual(size);
    const packed = 639 | (479 << 14);
    const lossless = [0, 0, 0, 0, 0x2f, ...[0, 8, 16, 24].map((by) => (packed >>> by) & 255)];
    expect(imageType(riff('VP8L', lossless))!.size).toEqual(size);
    const extended = (flags: number) => [10, 0, 0, 0, flags, 0, 0, 0, 127, 2, 0, 223, 1, 0];
    expect(imageType(riff('VP8X', extended(0)))!.size).toEqual(size);
    expect(imageType(riff('VP8X', extended(8)))!.size).toBeUndefined();
    expect(imageType(bytes('\0\0\0\x1cftypavif'))!.extension).toBe('avif');
    expect(imageType(bytes('<svg xmlns='))).toBeUndefined();
    expect(imageType(bytes('GIF89a'))).toBeUndefined();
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
