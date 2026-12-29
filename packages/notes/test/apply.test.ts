import {
  withEdits,
  readBatches,
  writeBatches,
  flatText,
  fold,
  type Block,
  type Book,
  type BookEdit,
  type EditBatch,
  type EditLedger,
  type Inline,
} from '@turner/core';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyEdits,
  editedPage,
  notionToBook,
  Refused,
  type NotionBlock,
  type NotionPen,
  type NotionRichText,
} from '../src/index.ts';
import { block, p, run, text } from './helpers.ts';

type Body = { rich_text: NotionRichText[]; checked?: boolean; color?: string };
const bodyOf = (value: NotionBlock) => (value as unknown as Record<string, Body>)[value.type!]!;

/** A page in Notion, as far as the API lets one change it. */
class Page implements NotionPen {
  blocks: NotionBlock[] = [];
  calls: string[] = [];
  /** Called before each request. */
  before: (call: string) => void = () => {};
  #count = 0;

  set(...blocks: NotionBlock[]) {
    this.blocks = blocks;
    const name = (all: readonly NotionBlock[], parent: string) =>
      all.forEach((value, i) => {
        value.id ??= `${parent}${i + 1}`;
        name(value.children ?? [], `${value.id}.`);
      });
    name(blocks, 'b');
  }

  #call(call: string) {
    this.calls.push(call);
    this.before(call);
  }

  #home(id: string, all = this.blocks): NotionBlock[] | undefined {
    if (all.some((value) => value.id === id)) return all;
    for (const { children } of all) {
      const found = children && this.#home(id, children as NotionBlock[]);
      if (found) return found;
    }
    return undefined;
  }
  get = (id: string) => this.#home(id)?.find((value) => value.id === id);

  read = async (id: string) => {
    this.#call(`read ${id}`);
    const found = this.get(id);
    return found && structuredClone({ ...found, has_children: (found.children ?? []).length > 0 });
  };
  update = async (id: string, body: Record<string, unknown>) => {
    this.#call(`update ${id}`);
    const found = this.get(id)!;
    const [[type, value]] = Object.entries(body) as [[string, Partial<Body>]];
    if (type !== found.type) throw new Error('400: cannot change the type');
    Object.assign(
      bodyOf(found),
      { ...value },
      value.rich_text && { rich_text: stored(value.rich_text) },
    );
  };
  insert = async (parent: string, blocks: Record<string, unknown>[], after?: string | null) => {
    this.#call(`insert ${parent}`);
    const home = parent === 'page' ? this.blocks : (this.get(parent)!.children as NotionBlock[]);
    const made = blocks.map((value) => {
      const type = value.type as string;
      const body = value[type] as Body;
      const made = block(type, { ...body, rich_text: stored(body.rich_text) });
      return Object.assign(made, {
        id: `made${++this.#count}`,
        created_time: new Date().toISOString(),
      });
    });
    const at =
      after === null
        ? 0
        : after === undefined
          ? home.length
          : home.findIndex(({ id }) => id === after) + 1;
    if (after && at === 0) throw new Error('404: no such block');
    home.splice(at, 0, ...made);
    return made.map(({ id }) => id!);
  };
  trash = async (id: string) => {
    this.#call(`trash ${id}`);
    const home = this.#home(id)!;
    home.splice(
      home.findIndex((value) => value.id === id),
      1,
    );
  };

  /** Lines such as `- bullet`, indented when nested. */
  get lines(): string[] {
    const marks: Record<string, string> = {
      bulleted_list_item: '- ',
      numbered_list_item: '1. ',
      heading_1: '# ',
      heading_2: '## ',
      heading_3: '### ',
      quote: '> ',
    };
    const read = (all: readonly NotionBlock[], indent: string): string[] =>
      all.flatMap((value) => {
        const { rich_text: words = [], checked } = bodyOf(value);
        const mark =
          value.type === 'to_do' ? `[${checked ? 'x' : ' '}] ` : (marks[value.type!] ?? '');
        return [
          indent + mark + words.map((w) => w.plain_text).join(''),
          ...read(value.children ?? [], `${indent}  `),
        ];
      });
    return read(this.blocks, '');
  }
}

const stored = (items: NotionRichText[]) =>
  items.map((item) => ({
    ...item,
    plain_text: item.text?.content ?? item.equation?.expression ?? '@',
  }));

const reading = { language: 'en', linkedPage: 'a linked page' };
let page: Page;
let ledger: EditLedger;
beforeEach(() => {
  page = new Page();
  ledger = { done: {}, made: {} };
});

const publish = (): Book => ({
  ...notionToBook({ blocks: page.blocks }, {}, { ownContentOnly: true, editable: true }),
  edits: ledger,
});
const apply = (batches: EditBatch[]) =>
  applyEdits(
    async () => editedPage('page', page.blocks, publish()),
    batches,
    ledger,
    page,
    reading,
  );
const batch = (seq: number, edits: BookEdit[], client = 'a'): EditBatch => ({
  client,
  seq,
  at: new Date().toISOString(),
  edits,
});
/** The words of a block in the book. */
const own = (id: string): Inline[] => {
  let found: Inline[] | undefined;
  const search = (blocks: readonly Block[]): void =>
    blocks.forEach((value) => {
      if ('inlines' in value && value.id === id) found ??= value.inlines;
      if (value.type === 'list') value.items.forEach((item) => search(item.blocks));
      if ('blocks' in value) search(value.blocks);
    });
  publish().sections.forEach(({ blocks }) => search(blocks));
  return structuredClone(found!);
};
const says = (words: string): Inline[] => (words ? [{ text: words }] : []);
const type = (id: string, inlines: Inline[] | string, base = own(id)): BookEdit => ({
  type: 'text',
  id,
  base,
  inlines: typeof inlines === 'string' ? says(inlines) : inlines,
});
const add = (id: string, after: string | null, words: string, more = {}): BookEdit => ({
  type: 'insert',
  id: `new-${id}`,
  after,
  parent: null,
  kind: 'paragraph',
  inlines: says(words),
  ...more,
});
const drop = (id: string): BookEdit => ({ type: 'delete', id, base: own(id) });
/** As it will be when published, without the IDs. */
const words = (book: Book): unknown =>
  JSON.parse(
    JSON.stringify(book.sections.map(({ blocks }) => blocks)),
    function (this: unknown, key, value) {
      if (key === 'id') return undefined;
      if (key !== 'inlines') return value;
      // Whether a run is in two pieces is of no account.
      const joined: Inline[] = [];
      for (const run of value as Inline[]) {
        const last = joined.at(-1);
        if (last && !run.styles && !last.styles && !run.atom && !last.atom) last.text += run.text;
        else joined.push({ ...run });
      }
      return joined;
    },
  );

/** Applies the edits, and checks that readers who have not got the result yet were shown the same. */
async function change(...edits: BookEdit[]) {
  const expected = words(withEdits(publish(), [batch(1, edits)]));
  const counts = await apply([batch(1, edits)]);
  expect(words(publish())).toEqual(expected);
  return counts;
}

describe('text', () => {
  const mention = {
    ...run('Secret plan', { color: 'red' }, 'https://example.com/secret'),
    type: 'mention',
    text: undefined,
    mention: { type: 'page', page: { id: 'other' } },
  } as NotionRichText;

  it('changes what the reader changed, and no other character', async () => {
    page.set(
      p([
        run('Say  "yes" -- or '),
        run('no', { color: 'red' }),
        run(', see '),
        mention,
        run('...'),
      ]),
    );
    const base = own('b1');
    expect(flatText(base)).toContain('“yes”—or no');
    const inlines = structuredClone(base);
    inlines.at(-1)!.text += ' Now.';
    inlines[0]!.text = inlines[0]!.text.replace('Say', 'Tell');
    await change(type('b1', inlines));
    const text = bodyOf(page.get('b1')!).rich_text;
    expect(text.map((item) => item.text?.content ?? item.mention)).toEqual([
      'Tell  "yes" -- or ',
      'no',
      ', see ',
      { type: 'page', page: { id: 'other' } },
      '... Now.',
    ]);
    expect(text[1]!.annotations!.color).toBe('red');
    expect(text[3]!.annotations!.color).toBe('red');
  });

  it('sets and clears styles without losing colours', async () => {
    page.set(p([run('one two three', { color: 'blue' })]));
    await change(
      type('b1', [{ text: 'one ' }, { text: 'two', styles: ['bold'] }, { text: ' three' }]),
    );
    const text = bodyOf(page.get('b1')!).rich_text;
    expect(text.map((t) => [t.text!.content, t.annotations!.bold, t.annotations!.color])).toEqual([
      ['one ', false, 'blue'],
      ['two', true, 'blue'],
      [' three', false, 'blue'],
    ]);
  });

  it('gives a block its new kind before others are put into it', async () => {
    page.set(p('One.'), p('Two.'));
    await change(
      { type: 'kind', id: 'b1', base: 'paragraph', kind: 'bullet' },
      {
        type: 'insert',
        id: 'new-inside',
        after: null,
        parent: 'b1',
        kind: 'bullet',
        inlines: says('In it.'),
      },
    );
    expect(page.lines).toEqual(['- One.', '  - In it.', 'Two.']);
  });

  it('keeps mentions and colours in text that is split off or joined on', async () => {
    page.set(
      p([run('First half. '), run('Second', { color: 'green' }), run(' half by '), mention]),
      p('Third.'),
    );
    const [first, second] = [own('b1'), own('b2')];
    const tail: Inline[] = [{ text: 'Second half by ' }, { ...first.find((r) => r.atom)! }];
    await change(
      type('b1', 'First half.'),
      {
        ...(add('x', 'b1', '') as Extract<BookEdit, { type: 'insert'; inlines: Inline[] }>),
        inlines: [...tail, ...says(' ').concat(second)],
      },
      { type: 'delete', id: 'b2', base: second },
    );
    expect(page.lines).toHaveLength(2);
    const moved = bodyOf(page.blocks[1]!).rich_text;
    expect(moved[0]).toMatchObject({
      text: { content: 'Second' },
      annotations: { color: 'green' },
    });
    expect(moved.some((item) => item.mention?.type === 'page')).toBe(true);
    expect(JSON.stringify(moved)).not.toContain('a linked page');
  });

  it('does not offer what it could not write back', () => {
    const preview = {
      ...mention,
      mention: { type: 'link_preview', link_preview: { url: 'https://a.example' } },
    };
    page.set(
      p([run('See '), preview as NotionRichText]),
      p(
        [run('here', {}, '/abc#def')].map((r) => ({
          ...r,
          text: { content: 'here', link: { url: '/abc' } },
        })),
      ),
      p('One.\n\nTwo.'),
      text('quote', 'Words.\n— Someone'),
      block('synced_block', { synced_from: { block_id: 'z' } }, [p('copy')]),
      text('toggle', 'Title', [p('inside')]),
    );
    const json = JSON.stringify(publish().sections);
    expect(json.match(/"editable":true/g)).toHaveLength(1);
    expect(own('b6.1')).toEqual(says('inside'));
  });

  it('says nothing of blocks unless it is asked to', () => {
    page.set(p([run('a '), mention]), text('to_do', 'b'));
    const book = notionToBook({ blocks: page.blocks }, {}, { ownContentOnly: true });
    expect(JSON.stringify(book)).not.toMatch(/"id":"b|editable|atom/);
  });
});

describe('blocks', () => {
  it('adds, removes, ticks and converts', async () => {
    page.set(
      text('heading_2', 'Plan'),
      p('One'),
      text('to_do', 'Two', [], { checked: false }),
      p('Three'),
      text('bulleted_list_item', 'Four'),
    );
    const counts = await change(
      add('1', 'b2', 'After one'),
      add('2', 'new-1', 'And then', { kind: 'todo', checked: true }),
      add('3', 'new-2', 'Title', { kind: 'heading1' }),
      { type: 'tick', id: 'b3', checked: true },
      { type: 'kind', id: 'b4', base: 'paragraph', kind: 'bullet' },
      drop('b2'),
      add('0', null, 'Very first'),
    );
    expect(page.lines).toEqual([
      'Very first',
      '## Plan',
      'After one',
      '[x] And then',
      '## Title',
      '[x] Two',
      '- Three',
      '- Four',
    ]);
    expect(counts).toMatchObject({ copied: 0, kept: 0 });
  });

  it('adds many at once, and goes by the reader’s names for them later', async () => {
    page.set(p('Start'), p('End'));
    const many = Array.from({ length: 150 }, (_, i) =>
      add(`${i}`, i ? `new-${i - 1}` : 'b1', `Line ${i}`),
    );
    await apply([batch(1, many)]);
    expect(page.lines.slice(0, 3)).toEqual(['Start', 'Line 0', 'Line 1']);
    expect(page.calls.filter((call) => call.startsWith('insert'))).toHaveLength(2);
    await apply([
      batch(2, [type('new-149', 'The last', says('Line 149')), add('z', 'new-149', 'Later')]),
    ]);
    expect(page.lines.slice(-3)).toEqual(['The last', 'Later', 'End']);
  });

  it('puts text inside items and quotes', async () => {
    page.set(text('bulleted_list_item', 'Item', [p('Inner')]), text('quote', 'Quote'));
    page.get('b2')!.children = [];
    await change(
      add('1', null, 'First inside', { parent: 'b1' }),
      add('2', 'b1.1', 'Second inside', { parent: 'b1' }),
      add('3', null, 'In it', { parent: 'b2' }),
    );
    expect(page.lines).toEqual([
      '- Item',
      '  First inside',
      '  Inner',
      '  Second inside',
      '> Quote',
      '  In it',
    ]);
  });

  it('leaves a block with others in it, unless they go too', async () => {
    page.set(
      text('bulleted_list_item', 'A', [p('Inner')]),
      text('bulleted_list_item', 'B', [p('Inner')]),
    );
    const counts = await change(drop('b1'), drop('b2'), drop('b2.1'), {
      type: 'kind',
      id: 'b1',
      base: 'bullet',
      kind: 'todo',
    });
    expect(page.lines).toEqual(['- A', '  Inner']);
    expect(counts.kept).toBe(1);
  });
});

describe('when the page has changed meanwhile', () => {
  it('keeps both versions, and goes on in the reader’s', async () => {
    page.set(p('Old words'), p('Next'));
    const edit = type('b1', 'Old words, mine');
    bodyOf(page.get('b1')!).rich_text = [run('Old words, theirs')];
    expect(await change(edit)).toEqual({ changed: 1, copied: 1, kept: 0, uncommented: 0 });
    await apply([batch(2, [type('b1', 'Old words, mine and more', says('Old words, mine'))])]);
    expect(page.lines).toEqual(['Old words, theirs', 'Old words, mine and more', 'Next']);
  });

  it('notices a change at the last moment', async () => {
    page.set(p('Old'), p('Doomed'), p('Other'));
    const edits = [
      type('b1', 'Mine'),
      drop('b2'),
      { type: 'kind', id: 'b3', base: 'paragraph', kind: 'quote' } as BookEdit,
    ];
    page.before = (call) => {
      if (call === 'read b1') bodyOf(page.get('b1')!).rich_text = [run('Theirs')];
      if (call === 'read b2') bodyOf(page.get('b2')!).rich_text = [run('Saved')];
      if (call === 'insert page' && page.calls.includes('read b3'))
        bodyOf(page.get('b3')!).rich_text = [run('Other!')];
    };
    await apply([batch(1, edits)]);
    expect(page.lines).toEqual(['Theirs', 'Mine', 'Saved', 'Other!', '> Other']);
  });

  it('puts what has lost its place at the end', async () => {
    page.set(p('Gone'), p('Here'));
    const edits = [type('b1', 'Gone, but written on'), add('1', 'b1', 'After it')];
    await page.trash('b1');
    await change(...edits);
    expect(page.lines.toSorted()).toEqual(['After it', 'Gone, but written on', 'Here']);
  });

  it('never touches a block that is not on the page', async () => {
    page.set(p('Here'), block('child_page', { title: 'Other' }, [p('Private')]));
    const base = says('Private');
    await apply([
      batch(1, [
        { type: 'text', id: 'b2.1', base, inlines: says('Hacked') },
        { type: 'delete', id: 'elsewhere', base },
        { type: 'delete', id: 'b2', base: [] },
        { type: 'tick', id: 'elsewhere', checked: true },
      ]),
    ]);
    expect(page.lines).toContain('  Private');
    expect(page.calls.filter((call) => !call.startsWith('insert'))).toEqual([]);
  });
});

describe('batches', () => {
  it('are applied once, in order, whatever arrives', async () => {
    page.set(p('A'));
    const one = batch(1, [type('b1', 'AB'), add('1', 'b1', 'x')]);
    const two = batch(2, [type('b1', 'ABC', says('AB')), add('2', 'b1', 'x')]);
    const three = batch(3, [type('b1', 'ABCD', says('ABC'))]);
    await apply([two, one, one]);
    await apply([one, two]);
    expect(page.lines).toEqual(['ABC', 'x', 'x']);
    ledger.done.a = 1;
    await apply([three]);
    expect(page.lines[0]).toBe('ABC');
    expect(ledger.done.a).toBe(1);
  });

  it('survive a failure at any request, without a loss or a double', async () => {
    const edits = () => [
      type('b1', 'One, changed'),
      add('1', 'b1', 'New'),
      add('2', 'new-1', 'Newer', { kind: 'bullet' }),
      { type: 'kind', id: 'b2', base: 'paragraph', kind: 'todo' } as BookEdit,
      drop('b3'),
    ];
    const start = () => page.set(p('One'), p('Two'), p('Three'));
    start();
    await apply([batch(1, edits())]);
    const expected = page.lines;
    const total = page.calls.length;
    for (let at = 1; at <= total; at++)
      for (const isSaved of [true, false]) {
        page = new Page();
        ledger = { done: {}, made: {} };
        start();
        const batches = [batch(1, edits())];
        const { insert, update, trash } = page;
        let count = 0;
        // The request is carried out, and its answer lost.
        const lost =
          <A extends unknown[], R>(request: (...values: A) => Promise<R>) =>
          async (...values: A): Promise<R> => {
            const result = await request(...values);
            if (++count === at) throw new Error('lost');
            return result;
          };
        Object.assign(page, { insert: lost(insert), update: lost(update), trash: lost(trash) });
        await apply(batches).catch(() => {});
        if (!isSaved) ledger = { done: {}, made: {} };
        Object.assign(page, { insert, update, trash });
        await apply(batches);
        expect(page.lines, `request ${at}`).toEqual(expected);
      }
  });

  it('from two readers of the same words are both kept', async () => {
    page.set(p('Same'));
    const base = own('b1');
    await apply([
      batch(1, [type('b1', 'Same, says A', base)], 'a'),
      batch(1, [type('b1', 'Same, says B', base)], 'b'),
    ]);
    expect(page.lines).toEqual(['Same, says A', 'Same, says B']);
  });

  it('are not held up by what Notion refuses', async () => {
    page.set(p('One'), p('Two'));
    page.before = (call) => {
      if (
        /^(update|trash)|^insert page$/.test(call) &&
        page.calls.filter((c) => c === call).length < 3
      )
        throw new Refused('400');
    };
    await apply([batch(1, [type('b1', 'One, mine'), drop('b2')])]);
    expect(page.lines).toEqual(['One', 'Two', 'One, mine']);
    expect(ledger.done.a).toBe(1);
  });

  it('share their place with what others write there', () => {
    const batches = [batch(1, [add('1', null, 'Line\nbreak “ü” 🦊')]), batch(2, [])];
    const text = `A note by someone\n${writeBatches(batches)}\n{"turner":9,"new":true}`;
    expect(readBatches(text)).toEqual({
      batches,
      others: ['A note by someone', '{"turner":9,"new":true}'],
    });
    expect(readBatches(text.slice(0, 60)).batches).toEqual([]);
    expect(
      readBatches('{"turner":1,"client":"a","seq":1,"at":"","edits":[{"type":"delete","id":"x"}]}')
        .batches,
    ).toEqual([]);
  });
});

it('writes the same text for any change of any text', async () => {
  // Small and repeatable.
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const parts = ['word', ' ', '  ', '"', "'", '--', '...', 'é', '🦊', ' - ', ',', 'a', '\n', 'x-1'];
  const make = () =>
    Array.from({ length: 1 + random(12) }, () => parts[random(parts.length)]!).join('');
  let tried = 0;
  for (let i = 0; i < 1500; i++) {
    page = new Page();
    ledger = { done: {}, made: {} };
    page.set(p([run(make(), { color: 'red' }), run(make(), { bold: true })]));
    const found = publish().sections[0]?.blocks[0];
    if (found?.type !== 'paragraph' || !found.editable) continue;
    const letters = flatText(found.inlines).split(/(?=[\s\S])/u);
    letters.splice(random(letters.length + 1), random(4), make());
    const wanted = letters
      .join('')
      .replace(/\s*\n\s*/g, ' ')
      .replace(/ +/g, ' ')
      .trim();
    if (!wanted) continue;
    tried++;
    await apply([batch(1, [type('b1', wanted, found.inlines)])]);
    const now = bodyOf(page.get('b1')!)
      .rich_text.map((item) => item.text!.content)
      .join('');
    // The marks may be set in another way, but the words are the reader's.
    expect(fold(now).text, JSON.stringify([flatText(found.inlines), wanted])).toBe(
      fold(wanted).text,
    );
  }
  expect(tried).toBeGreaterThan(150);
});
