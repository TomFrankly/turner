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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pace } from '../src/pages/claim.ts';
import { addPageBooks } from '../src/pages/index.ts';
import { block, commented, notionApi, richText, row } from './notion-api.ts';

type Row = ReturnType<typeof row>;
let api: Awaited<ReturnType<typeof notionApi>>;
let page: Row;

beforeEach(async () => {
  Object.assign(pace, { settle: 2, poll: 5, life: 45_000 });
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
const hear = (type?: string) => hearOf(worker, 'page', type);
async function hearOf(from: Worker, id: string, type = 'page.properties_updated') {
  const body = { type, entity: { id, type: 'page' } };
  const rawBody = JSON.stringify(body);
  const signature = await signWebhookPayload({ body: rawBody, verificationToken: 'secret' });
  const headers = { 'x-notion-signature': signature };
  await from.run('pageChanged', [{ deliveryId: '1', method: 'POST', body, rawBody, headers }], {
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
const published = (): Book => bookIn(page)!;
function bookIn({ properties }: Row): Book | undefined {
  const file = properties.Book.files.find(({ name }: { name: string }) => /json$/.test(name));
  return file && JSON.parse(api.uploads.get(file.file_upload.id)!.body);
}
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

it('asks Notion no more than it has to, and clears the edits away as it publishes them', async () => {
  const [first] = await start('One', 'Two');
  const seen: string[] = [];
  for (const [seq, before, after] of [
    [1, 'One', 'One!'],
    [2, 'One!', 'One?'],
  ] as const) {
    leave(batch(seq, [change(first!, before, after)]));
    const former = page.properties.Book.files;
    const { rich_text } = page.properties.Edits;
    // Whatever moment a block looks at the page, an edit is in the property or in the book.
    let text = rich_text;
    Object.defineProperty(page.properties.Edits, 'rich_text', {
      configurable: true,
      enumerable: true,
      get: () => text,
      set(next) {
        text = next;
        if (property() === '' && page.properties.Book.files === former) seen.push('too early');
      },
    });
    api.requests.length = 0;
    await hear();
    expect(property()).toBe('');
    expect(published().edits?.done).toEqual({ a: seq });
    expect(api.requests.filter((request) => !request.includes('/files/')).length).toBe(13);
  }
  expect(lines()).toEqual(['One?', 'Two']);
  expect(seen).toEqual([]);
});

it('keeps what is written while it works', async () => {
  const [first] = await start('One');
  leave(batch(1, [change(first!, 'One', 'Two')]));
  const { get } = api.uploads;
  const later = batch(2, [change(first!, 'Two', 'Three')]);
  let isDone = false;
  // The Worker is uploading the book when the next edit arrives.
  api.uploads.get = (name) => {
    if (!isDone) page.properties.Edits.rich_text.push(richText(`\n${writeBatches([later])}`));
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

/** What a second process would run. */
async function otherWorker(): Promise<Worker> {
  vi.resetModules();
  const [{ addPageBooks: add }, claim] = await Promise.all([
    import('../src/pages/index.ts'),
    import('../src/pages/claim.ts'),
  ]);
  Object.assign(claim.pace, pace);
  const worker = new Worker();
  add(worker);
  return worker;
}

const call = (from: Worker, body: string) =>
  from.run(
    'editsWaiting',
    [{ deliveryId: '1', method: 'POST', body: {}, rawBody: body, headers: {} }],
    { concreteOutput: true },
  );

const uuid = '0123456789abcdef0123456789abcdef';

/** A page with an ID like those in Notion. */
async function open(...texts: string[]) {
  const minutes = row('Minutes');
  minutes.properties.Edits = { type: 'rich_text', rich_text: [] };
  api.close();
  api = await notionApi({ [uuid]: minutes });
  vi.stubEnv('NOTION_API_BASE_URL', api.url);
  api.setBody(
    uuid,
    texts.map((words) => block('paragraph', words)),
  );
  return {
    minutes,
    edits: minutes.properties.Edits,
    ids: api.childrenOf(uuid).map(({ id }) => id as string),
  };
}

it('adds text once, however runs in different processes overlap', async () => {
  Object.assign(pace, { settle: 60, poll: 20 });
  const workers = [worker, await otherWorker(), await otherWorker()];
  let seed = 11;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 12; round++) {
    const { edits, ids } = await open('One', 'Two');
    const [one, two] = ids;
    const text = writeBatches([
      batch(1, [change(one!, 'One', 'One!'), add('1', one!, 'New'), add('2', 'new-1', 'New')]),
      batch(2, [
        { type: 'kind', id: two!, base: 'paragraph', kind: 'todo' },
        add('3', two!, 'Newer'),
      ]),
      batch(1, [change(one!, 'One', 'One?')], 'b'),
    ]);
    edits.rich_text = [richText(text)];
    api.slow(() => 1 + random(12));
    await Promise.all(
      workers.map(async (from) => {
        await new Promise((resolve) => setTimeout(resolve, random(120)));
        await call(from, uuid);
      }),
    );
    const lines = api
      .childrenOf(uuid)
      .map((value) =>
        value[value.type].rich_text.map((item: { plain_text: string }) => item.plain_text).join(''),
      );
    expect(lines).toEqual(['One!', 'One?', 'New', 'New', 'Two', 'Newer']);
    expect(edits.rich_text).toEqual([]);
  }
}, 60_000);

describe('a page with nothing on it', () => {
  const first: BookEdit = {
    type: 'insert',
    id: 'new-first',
    after: null,
    parent: null,
    kind: 'paragraph',
    inlines: [],
  };

  it('is published to be written in, and again only once it has been', async () => {
    await start();
    expect(published().sections.flatMap(({ blocks }) => blocks)).toEqual([]);
    expect(published().writing!.title).toEqual(text('Minutes'));
    expect(property()).toBe('');
    api.requests.length = 0;
    await hear('page.content_updated');
    expect(writes()).toEqual([]);

    const edits = [first, change('new-first', '', 'Dear diary'), add('2', 'new-first', 'More')];
    leave(batch(1, edits));
    await hear();
    expect(lines()).toEqual(['Dear diary', 'More']);
    expect(property()).toBe('');
    leave(batch(2, [change('new-first', 'Dear diary', 'Diary')]));
    await hear();
    expect(lines()).toEqual(['Diary', 'More']);
  });

  it('takes the first edits once, though its book is just being published', async () => {
    Object.assign(pace, { settle: 60, poll: 20 });
    const workers = [await otherWorker(), await otherWorker()];
    for (let round = 0; round < 12; round++) {
      const { edits, minutes } = await open();
      api.slow(() => 1 + ((round * 5) % 11));
      const created = hearOf(await otherWorker(), uuid, 'page.created');
      await new Promise((resolve) => setTimeout(resolve, round * 12));
      const mine = batch(1, [first, change('new-first', '', 'Dear diary')]);
      const isThere = () =>
        edits.rich_text.some((item: { plain_text: string }) => item.plain_text.includes('"seq"'));
      // As the block does, which adds to what is there.
      const add = () => {
        const there = edits.rich_text.map((item: { plain_text: string }) => item.plain_text);
        edits.rich_text = [richText([...there, writeBatches([mine])].join('\n'))];
      };
      add();
      await Promise.all([created, ...workers.map((from) => call(from, uuid))]);
      // A run may write over them before it has seen them. The block then finds them in neither place.
      if (!isThere() && !bookIn(minutes)?.edits) add();
      // Notion tells of the change as well, later.
      await hearOf(workers[0]!, uuid);
      expect(api.childrenOf(uuid).map((value) => value.paragraph.rich_text[0].plain_text)).toEqual([
        'Dear diary',
      ]);
      expect(bookIn(minutes)!.edits!.done).toEqual({ a: 1 });
      expect(edits.rich_text).toEqual([]);
    }
  }, 60_000);
});

it('takes over from a run that was cut off', async () => {
  const [first] = await start('One');
  leave(batch(1, [add('1', first!, 'New')]));
  const claim = JSON.stringify({ turner: 'claim', run: 'gone', until: Date.now() + 80 });
  page.properties.Edits.rich_text.push(richText(`\n${claim}`));
  const began = Date.now();
  await hear();
  expect(Date.now() - began).toBeGreaterThan(70);
  expect(lines()).toEqual(['One', 'New']);
  expect(property()).toBe('');
});

it('takes a call for a hint and nothing more', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await start('One');
  api.requests.length = 0;
  for (const body of ['', 'page', '{"page":"page"}', `${uuid}/children`, 'x'.repeat(10_000)])
    await call(worker, body);
  expect(api.requests).toEqual([]);
  api.fail({ request: /pages/, status: 404, code: 'object_not_found' });
  await call(worker, uuid);
  expect(api.requests).toEqual([`GET /v1/pages/${uuid}`]);
});

it('looks once more if a call comes before the edits', async () => {
  const { edits, ids } = await open('One');
  const run = call(worker, uuid);
  setTimeout(() => {
    edits.rich_text = [richText(writeBatches([batch(1, [change(ids[0]!, 'One', 'Two')])]))];
  }, 1000);
  await run;
  expect(api.childrenOf(uuid)[0]!.paragraph.rich_text[0].plain_text).toBe('Two');
}, 10_000);

const say = (...rich_text: object[]) => block('paragraph', { rich_text });
/** The words under each comment, which only this pretence of Notion knows. */
const comments = () =>
  Object.fromEntries(
    api
      .childrenOf('page')
      .flatMap((value) =>
        value[value.type].rich_text.flatMap((item: { comments?: string[]; plain_text: string }) =>
          (item.comments ?? []).map((name) => [name, item.plain_text]),
        ),
      ),
  );
const markdownCalls = () => api.requests.filter((request) => request.endsWith('/markdown'));

describe('comments on words', () => {
  let reader = 0;
  /** A page with a comment, and an edit that leaves the words under it alone. */
  async function startCommented(): Promise<EditBatch> {
    api.setBody('page', [
      say(richText('One word, a '), commented('remark', 'a'), richText(' on it')),
      block('paragraph', 'One word more'),
    ]);
    await hear('page.created');
    api.requests.length = 0;
    const [first, second] = api.childrenOf('page').map(({ id }) => id as string);
    return batch(
      1,
      [
        change(first!, 'One word, a remark on it', 'One name, a remark on it'),
        change(second!, 'One word more', 'One word less'),
      ],
      `reader-${++reader}`,
    );
  }
  const after = ['One name, a remark on it', 'One word less'];

  it('stay when other words of the block are changed', async () => {
    leave(await startCommented());
    await hear();
    expect(lines()).toEqual(after);
    expect(comments()).toEqual({ a: 'remark' });
    expect(api.markdowns).toHaveLength(1);
    expect(api.markdowns[0]).toHaveLength(1);
    expect(property()).toBe('');
  });

  it('cost a page without them one request', async () => {
    const [first, second] = await start('One', 'Two');
    api.requests.length = 0;
    leave(batch(1, [change(first!, 'One', 'Three'), change(second!, 'Two', 'Four')]));
    await hear();
    expect(lines()).toEqual(['Three', 'Four']);
    expect(markdownCalls()).toEqual(['GET /v1/pages/page/markdown']);
  });

  it('are not asked for if no text is changed', async () => {
    const [first] = await start('One');
    api.requests.length = 0;
    leave(batch(1, [add('1', first!, 'New')]));
    await hear();
    expect(markdownCalls()).toEqual([]);
  });

  it('come through a failure of any request', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const request of [/GET .*markdown/, /PATCH .*markdown/])
      for (const carriedOut of [false, true])
        for (const past of [0, 1]) {
          leave(await startCommented());
          api.fail({
            request,
            status: 500,
            code: 'internal_server_error',
            carriedOut,
            after: past,
          });
          await hear().catch(() => {});
          api.recover();
          await hear();
          expect(lines()).toEqual(after);
          expect(comments()).toEqual({ a: 'remark' });
          expect(property()).toBe('');
        }
    // Eight runs, each with the waits of a claim and of a retry.
  }, 30_000);

  it('go, and the words are saved, if Notion does not show or change the Markdown', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [request, status, code] of [
      [/GET .*markdown/, 403, 'restricted_resource'],
      [/PATCH .*markdown/, 400, 'validation_error'],
    ] as const) {
      leave(await startCommented());
      api.fail({ request, status, code });
      await hear();
      expect(lines()).toEqual(after);
      expect(comments()).toEqual({});
      expect(property()).toBe('');
    }
  });

  it('leave a version of someone else as it is', async () => {
    const edits = await startCommented();
    leave(edits);
    // Between the look at the block and the change.
    const [first] = api.childrenOf('page');
    api.fail({ request: /PATCH .*markdown/, status: 400, code: 'validation_error' });
    const meddle = setInterval(() => {
      if (api.requests.includes('PATCH /v1/pages/page/markdown'))
        first!.paragraph.rich_text[0] = richText('Another word, a ');
    }, 0);
    api.slow(() => 3);
    await hear();
    clearInterval(meddle);
    expect(lines()).toEqual(['Another word, a remark on it', ...after]);
    expect(comments()).toEqual({ a: 'remark' });
  });

  it('stay in the part of a page that its Markdown leaves out', async () => {
    const edits = await startCommented();
    const [first, second] = api.childrenOf('page').map(({ id }) => id as string);
    api.hidden.add(first!);
    leave(edits);
    await hear();
    expect(lines()).toEqual(after);
    expect(comments()).toEqual({ a: 'remark' });
    expect(markdownCalls()).not.toContain(`GET /v1/pages/${second}/markdown`);
  });

  it('stay for several edits, the text of which is split and changed again', async () => {
    api.setBody('page', [
      say(richText('First. '), commented('Second', 'a'), richText('. Third.')),
      say(commented('Other', 'b'), richText(' words')),
    ]);
    await hear('page.created');
    const [first, second] = api.childrenOf('page').map(({ id }) => id as string);
    leave(
      batch(1, [
        change(first!, 'First. Second. Third.', 'First. Second.'),
        add('1', first!, 'Third.'),
      ]),
      batch(2, [
        change(first!, 'First. Second.', '1st. Second!'),
        change(second!, 'Other words', 'Other *words*'),
      ]),
    );
    await hear();
    expect(lines()).toEqual(['1st. Second!', 'Third.', 'Other *words*']);
    expect(comments()).toEqual({ a: 'Second', b: 'Other' });
  });
});
