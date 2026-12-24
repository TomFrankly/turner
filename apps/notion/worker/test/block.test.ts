import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  DataSourceState,
} from '@notionhq/custom-blocks/data-sources';
import { describe, expect, it, vi } from 'vitest';
import { problemOf } from '../block/src/library-source.ts';
import { RowFiles } from '../block/src/row-files.ts';
import { coverFile, plainValue, textFile } from '../block/src/rows.ts';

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
    const files = new RowFiles(coverFile, () => now);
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
    const files = new RowFiles(coverFile, () => now);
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
    const files = new RowFiles(coverFile);
    const url = 'https://elsewhere.example/cover.webp';
    files.update([item({ type: 'external', name: 'cover', external: { url } })]);
    expect(await files.resolve('a', url)).toBeUndefined();
  });

  it('falls back to the cover of the page', () => {
    const cover = { type: 'external', external: { url: 'https://elsewhere.example/page.webp' } };
    expect(coverFile(data({ cover: [{ type: 'unavailable' }] }, cover))!.url).toContain(
      'page.webp',
    );
  });

  it('tells the text of a page from other attachments', () => {
    const text = upload('x', minute, 'page-0123456789abcdef-420.json');
    expect(textFile(data({ book: [upload('x', minute, 'notes.json'), text] }))!.name).toBe(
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
