import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  DataSourceState,
} from '@notionhq/custom-blocks/data-sources';
import type { Block, Book, ShelfBook } from '@turner/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problemOf } from '../block/src/library-source.ts';
import { fromRows } from '../../../../packages/library/src/index.ts';
import { measureImages } from '../../../../packages/typeset/src/images.ts';
import { RowFiles } from '../block/src/row-files.ts';
import {
  bookFiles,
  coverFiles,
  columns,
  iconFiles,
  plainValue,
  rowValues,
} from '../block/src/rows.ts';
import { sameOrNew } from '../block/src/same-book.ts';
import { Texts } from '../block/src/texts.ts';
import type { PageBook } from '../block/src/view.ts';
import { filesHost } from '../src/config.ts';

vi.mock('virtual:bundled-books', () => ({ default: {} }));

const minute = 60_000;
const upload = (signature: string, expires: number, name = 'cover.webp') => ({
  type: 'file',
  name,
  file: {
    url: `https://files.example/${name}?${signature}`,
    expiryTime: new Date(expires).toISOString(),
  },
});

function data(files: Record<string, object[]>, cover: object | null = null) {
  const properties = Object.fromEntries(
    Object.entries(files).map(([key, files]) => [key, { type: 'files', files }]),
  );
  return { cover, getPropertyByKey: (key: string) => properties[key] ?? null } as never;
}

function item(file: object, fresh?: object) {
  const get = vi.fn(async () => ({ status: 'success', data: data({ cover: [fresh ?? file] }) }));
  return {
    page: { target: { pageId: 'a' }, get },
    data: data({ cover: [file] }),
  } as unknown as DataSourceQueryItem;
}

describe('files of a row', () => {
  it('keeps an address while it works, and takes the new one when it is about to expire', () => {
    let now = 0;
    const files = new RowFiles(coverFiles, () => now);
    files.update([item(upload('first', 60 * minute))]);
    now = 30 * minute;
    files.update([item(upload('second', 90 * minute))]);
    expect(files.known('a')!.url).toContain('first');
    now = 59.5 * minute;
    files.update([item(upload('third', 119 * minute))]);
    expect(files.known('a')!.url).toContain('third');
  });

  it('asks Notion once for a new address when the old one expired', async () => {
    let now = 0;
    const files = new RowFiles(coverFiles, () => now);
    const row = item(upload('old', 60 * minute), upload('new', 180 * minute));
    files.update([row]);
    now = 61 * minute;
    const found = await Promise.all([files.resolve('a'), files.resolve('a')]);
    expect(found.map((file) => file!.url)).toEqual(
      Array(2).fill('https://files.example/cover.webp?new'),
    );
    expect(row.page.get).toHaveBeenCalledTimes(1);
  });

  it('gives up on a link elsewhere that fails', async () => {
    const files = new RowFiles(coverFiles);
    const url = 'https://elsewhere.example/cover.webp';
    files.update([item({ type: 'external', name: 'cover', external: { url } })]);
    expect(await files.resolve('a', url)).toBeUndefined();
  });

  it('falls back to the cover of the page', () => {
    const cover = { type: 'external', external: { url: 'https://elsewhere.example/page.webp' } };
    expect(coverFiles(data({ cover: [{ type: 'unavailable' }] }, cover))[0]!.url).toContain(
      'page.webp',
    );
  });

  it('tells the text of a page from other attachments', () => {
    const text = upload('x', minute, 'page-0123456789abcdef-420.json');
    expect(bookFiles(data({ book: [upload('x', minute, 'notes.json'), text] }))[0]!.name).toBe(
      text.name,
    );
  });
});

it('treats a value that the viewer may not see as absent', () => {
  expect(plainValue({ id: 'x', type: 'title', restricted: true, title: null })).toBeUndefined();
});

describe('what stands in the way of showing books', () => {
  const available = { status: 'success', type: 'available' } as DataSourceState;
  const failed = (code: string, items: unknown[] = []) =>
    ({
      status: 'error',
      items,
      hasMore: false,
      error: { code, message: code, isRetryable: true },
    }) as DataSourceQuerySnapshot;

  it.each([
    ['unbound', { status: 'success', type: 'not_bound' }, undefined],
    ['forbidden', { status: 'success', type: 'unavailable' }, undefined],
    ['loading', available, undefined],
    ['forbidden', available, failed('grant_required')],
    ['failed', available, failed('request_timeout')],
    [undefined, available, failed('request_timeout', [{}])],
    [undefined, available, { status: 'success', items: [], hasMore: false }],
  ])('%s', (kind, binding, snapshot) => {
    expect(problemOf(binding as DataSourceState, snapshot as DataSourceQuerySnapshot)?.kind).toBe(
      kind,
    );
  });
});

describe('images of a page', () => {
  afterEach(() => vi.unstubAllGlobals());

  const name = 'page-0123456789abcdef-420.json';
  const [boats, tide] = ['a', 'b'].map((digit) => `page-image-${digit.repeat(32)}.png`);
  const image = (src: string, caption: string): Block => ({
    type: 'image',
    src,
    width: 640,
    height: 480,
    caption: [{ text: caption }],
  });
  const book: Book = {
    meta: { title: 'Regatta', author: '', language: 'en' },
    sections: [
      { id: 'a', kind: 'chapter', blocks: [image(boats!, 'Boats'), image(tide!, 'Low tide')] },
    ],
  };

  function open(attached: string[], working = /./) {
    const attach = (signature: string) => ({
      book: attached.map((name) => upload(signature, Date.now() + 60 * minute, name)),
    });
    const get = vi.fn(async () => ({ status: 'success', data: data(attach('new')) }));
    const row = { page: { target: { pageId: 'a' }, get }, data: data(attach('old')) };
    vi.stubGlobal('fetch', async (url: string) => {
      if (!working.test(url)) return new Response('Expired', { status: 403 });
      return new Response(url.includes('.json') ? JSON.stringify(book) : url);
    });
    const texts = new Texts();
    texts.pages.update([row as unknown as DataSourceQueryItem]);
    return { texts, get, load: () => texts.load({ id: 'a', title: 'Regatta' } as ShelfBook) };
  }

  it('are loaded by name, from new addresses when the old ones fail', async () => {
    const { texts, get } = open([name, boats!, tide!], /new/);
    const [one, other] = await Promise.all([texts.image('a', boats!), texts.image('a', tide!)]);
    expect(await one!.text()).toContain(boats);
    expect(await other!.text()).toContain(tide);
    expect(get).toHaveBeenCalledTimes(1);
    await expect(texts.image('a', 'page-image-none.png')).rejects.toThrow('not available');
  });

  it('can still be loaded for a reader of the text that they have been taken from', async () => {
    const { texts, load } = open([name, boats!]);
    await load();
    texts.pages.update([]);
    expect(await (await texts.image('a', boats!)).text()).toContain(boats);
  });

  it('leave their captions behind when they are missing', async () => {
    const { texts, load } = open([name, boats!]);
    const measured = await measureImages(await load(), (src) => texts.image('a', src));
    expect(measured.sections[0]!.blocks).toEqual([
      image(boats!, 'Boats'),
      { type: 'quote', blocks: [{ type: 'paragraph', inlines: [{ text: 'Low tide' }] }] },
    ]);
  });
});

describe('what can be written in a page', () => {
  afterEach(() => vi.unstubAllGlobals());

  const published = [{ text: 'Regatta', bold: true }];
  async function writingOf(title: string, writing?: Book['writing'], words = 'Regatta') {
    const book: Book = {
      meta: { title: words, author: '', language: 'en' },
      sections: [],
      ...(writing && { writing }),
    };
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(book)));
    const file = upload('signed', Date.now() + 60 * minute, 'page-0123456789abcdef-420.json');
    const row = { page: { target: { pageId: 'a' } }, data: data({ book: [file] }) };
    const texts = new Texts();
    texts.pages.update([row as unknown as DataSourceQueryItem]);
    return (await texts.load({ id: 'a', title } as ShelfBook)).writing;
  }

  it('is as its text says', async () => {
    expect(await writingOf('Regatta', { title: published })).toEqual({ title: published });
    expect(await writingOf('Regatta', {})).toEqual({});
    expect(await writingOf('Regatta')).toBeUndefined();
  });

  it('has the title that the row has now', async () => {
    const renamed = { title: [{ text: 'Summer regatta' }] };
    expect(await writingOf('Summer regatta', { title: published })).toEqual(renamed);
    expect(await writingOf('Summer regatta', {})).toEqual({});
  });

  it('keeps a title that only reads differently in the row', async () => {
    const quoted = { title: [{ text: 'The ‘Tern’', italic: true }] };
    expect(await writingOf("The 'Tern'", quoted, 'The ‘Tern’')).toEqual(quoted);
    const day = { text: 'March 5, 2024', atom: true as const };
    const dated = { title: [{ text: 'Regatta on ' }, day] };
    expect(await writingOf('Regatta on 2024-03-05', dated, 'Regatta on March 5, 2024')).toEqual(
      dated,
    );
  });

  it('leaves out a title that is gone or hidden', async () => {
    expect(await writingOf('Untitled', { title: published })).toEqual({});
  });
});

describe('a book on the shelf', () => {
  const page = (changes: Partial<PageBook> = {}): PageBook => ({
    id: 'a',
    title: 'Harbour briefing',
    author: '',
    readable: true,
    coverUrl: `${filesHost}/cover.webp?signature=1`,
    ...changes,
  });
  beforeEach(() => vi.stubGlobal('location', new URL('https://block.example')));
  afterEach(() => vi.unstubAllGlobals());

  it('stays the same when only the signature of its cover is new', () => {
    const known = sameOrNew(undefined, page());
    expect(sameOrNew(known, page({ coverUrl: `${filesHost}/cover.webp?signature=2` }))).toBe(known);
  });

  it('is another when something that can be seen has changed', () => {
    const known = sameOrNew(undefined, page());
    for (const change of [
      { title: 'Harbour report' },
      { date: '2026-10-01' },
      { icon: { emoji: '⚓' } },
      { coverUrl: `${filesHost}/other.webp?signature=1` },
    ])
      expect(sameOrNew(known, page(change))).not.toBe(known);
  });

  it('does without pictures from places that cannot be read', () => {
    const elsewhere = 'https://pictures.example/a.png';
    const book = sameOrNew(undefined, page({ coverUrl: elsewhere, icon: { url: elsewhere } }));
    expect(book).not.toHaveProperty('coverUrl');
    expect(book).not.toHaveProperty('icon');
  });
});

describe('icons and dates of a page', () => {
  it('are read from its row', () => {
    const uploaded = { icon: upload('signed', 60 * minute, 'icon.png') } as never;
    const values: Record<string, object> = {
      title: { type: 'title', title: [{ plainText: 'Harbour briefing' }] },
      date: { type: 'date', date: { start: '2024-03-05' } },
    };
    const row = {
      page: { target: { pageId: 'a' } },
      data: {
        icon: { type: 'emoji', emoji: '⚓' },
        getPropertyByKey: (key: string) => values[key] ?? null,
      },
    } as unknown as DataSourceQueryItem;
    expect(fromRows([rowValues(row)], columns)).toEqual([
      { id: 'a', title: 'Harbour briefing', author: '', date: '2024-03-05', icon: { emoji: '⚓' } },
    ]);
    expect(iconFiles(uploaded)[0]!.expires).toBe(60 * minute);
    expect(iconFiles({ icon: null } as never)).toEqual([]);
  });
});
