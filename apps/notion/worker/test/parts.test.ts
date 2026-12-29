import { signWebhookPayload } from '@notionhq/client';
import { Worker } from '@notionhq/workers';
import {
  withEdits,
  writeBatches,
  type Block,
  type Book,
  type BookEdit,
  type EditBatch,
  type Inline,
  type ListItem,
} from '@turner/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pace } from '../src/pages/claim.ts';
import { addPageBooks } from '../src/pages/index.ts';
import { block, commented, notionApi, richText, row } from './notion-api.ts';

/** Edits of what is more than text, from the property to the page and back into the book. */
type Json = Record<string, any>;
let api: Awaited<ReturnType<typeof notionApi>>;
let page: Json;

beforeEach(async () => {
  Object.assign(pace, { settle: 2, poll: 5, life: 45_000 });
  vi.stubEnv('WEBHOOK_VERIFICATION_TOKEN', 'secret');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  page = row('Tides');
  page.properties.Edits = { type: 'rich_text', rich_text: [] };
  api = await notionApi({ page });
  vi.stubEnv('NOTION_API_TOKEN', 'not-a-token');
  vi.stubEnv('NOTION_API_BASE_URL', api.url);
  const png = Buffer.alloc(24);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png);
  png.writeUInt32BE(40, 16);
  png.writeUInt32BE(20, 20);
  api.files.set('harbour.png', png);
});
afterEach(() => {
  api.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const worker = new Worker();
addPageBooks(worker);

async function hear(type = 'page.properties_updated') {
  const body = { type, entity: { id: 'page', type: 'page' } };
  const rawBody = JSON.stringify(body);
  const signature = await signWebhookPayload({ body: rawBody, verificationToken: 'secret' });
  const headers = { 'x-notion-signature': signature };
  await worker.run('pageChanged', [{ deliveryId: '1', method: 'POST', body, rawBody, headers }], {
    concreteOutput: true,
  });
}
const published = (): Book => {
  const file = page.properties.Book.files.find(({ name }: Json) => /json$/.test(name));
  return JSON.parse(api.uploads.get(file.file_upload.id)!.body);
};
let readers = 0;
const batchOf = (edits: BookEdit[]): EditBatch => ({
  client: `reader-${++readers}`,
  seq: 1,
  at: new Date().toISOString(),
  edits,
});
const leave = (batch: EditBatch) => {
  page.properties.Edits.rich_text = writeBatches([batch])
    .match(/[\s\S]{1,2000}/g)!
    .map((text) => richText(text));
};
const says = (text: string): Inline[] => (text ? [{ text }] : []);
const plain = (items: Json[] = []): string => items.map(({ plain_text: text }) => text).join('');

/** What is on the page, a line for each block. */
function lines(parent = 'page', indent = ''): string[] {
  return api.childrenOf(parent).flatMap((value): string[] => {
    const { rich_text, caption, cells, language, checked } = value[value.type];
    const words = cells ? cells.map(plain).join(' | ') : plain(rich_text);
    const more = [language, caption?.length && plain(caption), checked && 'done'].filter(Boolean);
    return [
      [`${indent}${value.type}: ${words}`.trimEnd(), ...more].join(' / '),
      ...lines(value.id, `${indent}  `),
    ];
  });
}
/** What the book says, without the names of its blocks. */
const words = (book: Book): unknown =>
  JSON.parse(
    JSON.stringify([book.meta.title, book.sections], (key, value) =>
      /^(?:id|headingId|rowSources|removable|src)$/.test(key) ? undefined : value,
    ),
  );

const image = () =>
  block('image', {
    type: 'file',
    caption: [],
    file: { url: `${api.url}/files/harbour.png?exp=1` },
  });
const cells = (...texts: string[]) => ({ cells: texts.map((text) => [richText(text)]) });
const table = (width = 2) =>
  block('table', { table_width: width, has_column_header: true, has_row_header: false }, [
    block('table_row', cells('Harbour', 'Tide')),
    block('table_row', cells('Whitby', '5.1')),
    block('table_row', cells('Hull', '6.9')),
  ]);

async function start(...blocks: Json[]): Promise<Block[]> {
  page.properties.Name.title = [richText('Tides')];
  page.properties.Book.files = [];
  page.properties.Edits.rich_text = [];
  api.setBody('page', blocks);
  await hear('page.created');
  return published().sections[0]!.blocks;
}
const itemsOf = (value: Block | undefined): ListItem[] =>
  value?.type === 'list' ? value.items : [];
const rowsOf = (value: Block | undefined) => (value?.type === 'table' ? value.rowSources! : []);

/** A page of everything, and a change to all of it. */
async function everything(): Promise<BookEdit[]> {
  const blocks = await start(
    block('paragraph', 'Opening'),
    block('bulleted_list_item', 'A'),
    block('bulleted_list_item', 'B', [
      block('to_do', { rich_text: [richText('C', { bold: true })], checked: true, color: 'red' }, [
        block('paragraph', 'D'),
      ]),
    ]),
    block('bulleted_list_item', 'E'),
    table(),
    block('code', {
      rich_text: [richText('let a;\n\tb  = 1')],
      language: 'javascript',
      caption: [],
    }),
    image(),
    image(),
    block('callout', { rich_text: [richText('Mind the step')], icon: null }),
    block('divider', {}),
    block('paragraph', 'End'),
  );
  const [opening, list, tables, code, first, second, callout, divider] = blocks;
  const [a, b] = itemsOf(list);
  const [, whitby, hull] = rowsOf(tables);
  const picture = second as Extract<Block, { type: 'image' }>;
  return [
    { type: 'title', id: 'title', base: says('Tides'), inlines: says('High tides') },
    { type: 'move', id: b!.id!, after: null, parent: a!.id! },
    { type: 'text', id: b!.id!, base: says('B'), inlines: says('B, changed') },
    { type: 'cell', id: whitby!.id, column: 1, base: says('5.1'), inlines: says('5.2') },
    {
      type: 'insert-row',
      id: 'new-row',
      table: tables!.id!,
      after: whitby!.id,
      cells: [says('Hove'), says('4.4')],
    },
    { type: 'delete-row', id: hull!.id, table: tables!.id!, base: [says('Hull'), says('6.9')] },
    {
      type: 'code',
      id: code!.id!,
      base: 'let a;\n\tb  = 1',
      text: 'let a;\n\tb  = 2',
      language: 'typescript',
    },
    { type: 'caption', id: first!.id!, base: [], inlines: says('The harbour') },
    { type: 'delete', id: picture.id!, base: [], seen: picture.removable! },
    {
      type: 'text',
      id: callout!.id!,
      base: says('Mind the step'),
      inlines: says('Mind both steps'),
    },
    { type: 'delete', id: divider!.id!, base: [] },
    { type: 'insert', id: 'new-rule', after: opening!.id!, parent: null, kind: 'divider' },
    {
      type: 'insert',
      id: 'new-code',
      after: 'new-rule',
      parent: null,
      kind: 'code',
      text: 'x = 1',
      language: 'python',
    },
    {
      type: 'insert',
      id: 'new-call',
      after: 'new-code',
      parent: null,
      kind: 'callout',
      inlines: says('Note'),
    },
  ];
}
const changed = [
  'paragraph: Opening',
  'divider:',
  'code: x = 1 / python',
  'callout: Note',
  'bulleted_list_item: A',
  '  bulleted_list_item: B, changed',
  '    to_do: C / done',
  '      paragraph: D',
  'bulleted_list_item: E',
  'table:',
  '  table_row: Harbour | Tide',
  '  table_row: Whitby | 5.2',
  '  table_row: Hove | 4.4',
  'code: let a;\n\tb  = 2 / typescript',
  'image: / The harbour',
  'callout: Mind both steps',
  'paragraph: End',
];

it('takes a change of everything into the page, as the book shows it before', async () => {
  const batch = batchOf(await everything());
  const shown = words(withEdits(published(), [batch]));
  leave(batch);
  await hear();
  expect(lines()).toEqual(changed);
  expect(plain(page.properties.Name.title)).toBe('High tides');
  expect(words(published())).toEqual(shown);
  const [, item] = api.childrenOf('page').filter(({ type }) => type === 'bulleted_list_item');
  expect(item).toBeDefined();
  const moved = api.childrenOf(api.childrenOf('page')[4]!.id)[0]!;
  expect(api.childrenOf(moved.id)[0]!.to_do).toMatchObject({
    color: 'red',
    rich_text: [{ annotations: { bold: true } }],
  });
  const before = lines();
  api.requests.length = 0;
  await hear('page.content_updated');
  expect(lines()).toEqual(before);
  expect(api.requests.filter((request) => !request.startsWith('GET'))).toEqual([]);
});

it('comes through a failure of any request, wherever it is', async () => {
  let failed = 0;
  for (const [carriedOut, isCutOff] of [
    [true, false],
    [false, false],
    [true, true],
    [false, true],
  ])
    for (let after = 0; ; after++) {
      leave(batchOf(await everything()));
      api.requests.length = 0;
      api.fail({
        request: /^(?:PATCH|DELETE)/,
        status: 502,
        code: 'bad_gateway',
        carriedOut,
        after,
      });
      // Then the book cannot say how far it came.
      if (isCutOff) api.fail({ request: /file_uploads$/, status: 502, code: 'bad_gateway' });
      const isDone = await hear().then(
        () => true,
        () => false,
      );
      api.recover();
      if (isDone || after > 40) break;
      failed++;
      const request = api.requests.findLast((request) => /^(?:PATCH|DELETE)/.test(request));
      await hear();
      await hear();
      expect(lines(), `${carriedOut} ${isCutOff} ${after} ${request}`).toEqual(changed);
      expect(plain(page.properties.Name.title)).toBe('High tides');
    }
  expect(failed).toBeGreaterThan(30);
}, 120_000);

it('keeps what was changed in Notion, and puts the version of the reader after it', async () => {
  const edits = await everything();
  const all = api.childrenOf('page');
  const other = (value: Json, name: string, text: string) =>
    (value[value.type][name] = [richText(text)]);
  other(all[5]!, 'rich_text', 'let c;');
  other(all[6]!, 'caption', 'A quay');
  other(all[7]!, 'caption', 'A boat');
  const [, whitby, hull] = api.childrenOf(all[4]!.id);
  whitby!.table_row.cells[1] = [richText('5.5')];
  hull!.table_row.cells[1] = [richText('7.0')];
  page.properties.Name.title = [richText('Low tides')];
  leave(batchOf(edits));
  await hear();
  expect(plain(page.properties.Name.title)).toBe('Low tides');
  expect(lines().slice(9, -2)).toEqual([
    'table:',
    '  table_row: Harbour | Tide',
    '  table_row: Whitby | 5.5',
    '  table_row: Hove | 4.4',
    '  table_row: Hull | 7.0',
    'paragraph: 5.2',
    'code: let c; / javascript',
    'code: let a;\n\tb  = 2 / typescript',
    'image: / A quay',
    'paragraph: The harbour',
    'image: / A boat',
  ]);
});

it('does not take another picture in the same place for the one that was deleted', async () => {
  const [picture] = (await start(image(), block('paragraph', 'End'))) as Json[];
  const own = api.childrenOf('page')[0]!;
  // Another signature is the same picture.
  own.image.file.url = `${api.url}/files/harbour.png?exp=2`;
  await hear('page.content_updated');
  expect((published().sections[0]!.blocks[0] as Json).removable).toBe(picture!.removable);
  own.image.file.url = `${api.url}/files/quay.png?exp=2`;
  leave(batchOf([{ type: 'delete', id: own.id, base: [], seen: picture!.removable }]));
  await hear();
  expect(lines()).toEqual(['image:', 'paragraph: End']);
});

it('moves nothing that would lose something, and says so in the book', async () => {
  const blocks = await start(
    block('bulleted_list_item', 'A'),
    block('bulleted_list_item', 'with a picture', [image()]),
    block('bulleted_list_item', { rich_text: [commented('remark', 'x')] }),
    block('bulleted_list_item', 'around one', [
      block('paragraph', { rich_text: [commented('on this', 'y')] }),
    ]),
    block('bulleted_list_item', 'E'),
  );
  const items = itemsOf(blocks[0]);
  expect(items.map(({ movable }) => movable)).toEqual([
    true,
    undefined,
    undefined,
    undefined,
    true,
  ]);
  const before = lines();
  const ids = api.childrenOf('page').map(({ id }) => id);
  const moves = items
    .slice(1, 4)
    .map(({ id }): BookEdit => ({ type: 'move', id: id!, after: null, parent: items[0]!.id! }));
  leave(batchOf(moves));
  await hear();
  expect(lines()).toEqual(before);
  expect(api.childrenOf('page').map(({ id }) => id)).toEqual(ids);
});

it('leaves an item where it is if someone writes in it while it is being moved', async () => {
  const items = itemsOf((await start(block('to_do', 'A'), block('to_do', 'B')))[0]);
  leave(batchOf([{ type: 'move', id: items[1]!.id!, after: null, parent: items[0]!.id! }]));
  let isLate = false;
  // Notion is slow, so that there is time.
  api.slow(() => {
    const made = api.childrenOf(items[0]!.id!).length > 0;
    if (made && !isLate) {
      isLate = true;
      api.childrenOf('page')[1]!.to_do.rich_text = [richText('B, and more')];
    }
    return 1;
  });
  await hear();
  expect(isLate).toBe(true);
  expect(lines()).toEqual(['to_do: A', 'to_do: B, and more']);
});

it('is not moved if Notion does not say where there are comments', async () => {
  const items = itemsOf((await start(block('to_do', 'A'), block('to_do', 'B')))[0]);
  leave(batchOf([{ type: 'move', id: items[1]!.id!, after: null, parent: items[0]!.id! }]));
  for (let i = 0; i < 2; i++)
    api.fail({ request: /markdown$/, status: 403, code: 'restricted_resource' });
  await hear();
  expect(lines()).toEqual(['to_do: A', 'to_do: B']);
  expect(itemsOf(published().sections[0]!.blocks[0])[0]!.movable).toBeUndefined();
});

it('offers no change of cells that others cover, or of code that has comments', async () => {
  const merged = table();
  merged.table.merged_cells = [{ row_index: 0, column_index: 0, row_span: 1, column_span: 2 }];
  const code = block('code', { rich_text: [commented('x', 'y')], language: 'c', caption: [] });
  const [value, second] = (await start(merged, code)) as Json[];
  expect(value).toMatchObject({ type: 'table', id: merged.id });
  expect(value!.rowSources).toBeUndefined();
  expect(second).toEqual({ type: 'code', id: code.id, text: 'x', language: 'c' });
});

it('makes mentions of dates and pages, and only words of what Notion refuses', async () => {
  const [first] = await start(block('paragraph', 'Due '), block('paragraph', 'End'));
  const date: Inline = {
    text: 'today',
    atom: true,
    mention: { type: 'date', start: '2026-05-01T09:30', timeZone: 'Europe/London' },
  };
  const other: Inline = { text: 'Harbours', atom: true, mention: { type: 'page', id: 'p-1' } };
  const wrong: Inline = { text: 'soon', atom: true, mention: { type: 'date', start: 'soon' } };
  leave(
    batchOf([
      {
        type: 'text',
        id: first!.id!,
        base: says('Due '),
        inlines: [{ text: 'Due ' }, date, { text: ', see ' }, other, { text: ' ' }, wrong],
      },
      {
        type: 'insert',
        id: 'new-1',
        after: first!.id!,
        parent: null,
        kind: 'paragraph',
        inlines: [
          { text: 'From ' },
          { ...date, mention: { type: 'date', start: '2026-05-01', end: '2026-05-04' } },
        ],
      },
    ]),
  );
  await hear();
  const [own, added] = api.childrenOf('page');
  expect(own!.paragraph.rich_text.map((item: Json) => item.mention ?? item.text.content)).toEqual([
    'Due ',
    { type: 'date', date: { start: '2026-05-01T09:30', time_zone: 'Europe/London' } },
    ', see ',
    { type: 'page', page: { id: 'p-1' } },
    ' soon',
  ]);
  expect(added!.paragraph.rich_text[1].mention.date).toEqual({
    start: '2026-05-01',
    end: '2026-05-04',
  });
  const [book] = published().sections[0]!.blocks as Json[];
  expect(book!.inlines[3]).toMatchObject({ text: 'a linked page', mention: { id: 'p-1' } });
  expect(book!.inlines[1].mention).toMatchObject({ type: 'date', start: '2026-05-01T09:30' });

  // A page that the connection may not see.
  const inlines = [
    ...book!.inlines,
    { text: ' and ' },
    { ...other, mention: { type: 'page', id: 'p-2' } },
  ];
  leave(batchOf([{ type: 'text', id: own!.id, base: book!.inlines, inlines }]));
  api.fail({ request: /^PATCH .*blocks/, status: 404, code: 'object_not_found' });
  await hear();
  expect(plain(api.childrenOf('page')[0]!.paragraph.rich_text)).toBe(
    'Due @, see @ soon and Harbours',
  );
  expect(lines()).toHaveLength(3);
});

it('keeps the comments of a text into which a date is put', async () => {
  const [first] = await start(
    block('paragraph', { rich_text: [commented('Agreed', 'x'), richText(' on it')] }),
  );
  const date: Inline = {
    text: 'today',
    atom: true,
    mention: { type: 'date', start: '2026-05-01' },
  };
  const inlines = [{ text: 'Agreed on it ' }, date];
  leave(batchOf([{ type: 'text', id: first!.id!, base: says('Agreed on it'), inlines }]));
  await hear();
  const [own] = api.childrenOf('page');
  expect(own!.paragraph.rich_text[0]).toMatchObject({ plain_text: 'Agreed', comments: ['x'] });
  expect(own!.paragraph.rich_text.at(-1).mention.date).toEqual({ start: '2026-05-01' });
});
