import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@notionhq/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { importNotes, type Settings } from '../scripts/import-notes.ts';
import { noteBlocks } from '../scripts/import/note-blocks.ts';
import { Pace } from '../scripts/import/pace.ts';
import { readNote, readNotes } from '../scripts/import/note-files.ts';
import { block, notionApi, richText } from './notion-api.ts';

const sources = {
  notes: {
    Name: { type: 'title' },
    Tags: { type: 'relation', relation: { data_source_id: 'tags' } },
    Date: { type: 'date' },
    Book: { type: 'files' },
  },
  tags: { Name: { type: 'title' }, Colour: { type: 'rich_text' } },
};
const tags = [
  { title: 'Garden', icon: '🌱', color: '#5b7f4a' },
  { title: 'Boats', icon: '⛵' },
];
const garden = `---
title: "Beans: a trial"
tags:
  - Garden
  - Boats
date: 2026-03-04
icon: 🫘
---

# Beans: a trial

Sown *late*, see [the plan](https://example.com/plan) and [another](other.md).

- Rows
  - North
    - Climbing
      - Two poles
        | Pole | Beans |
        | ---- | ----- |
        | 1    | 12    |
    - Dwarf
  - South
- [x] Water
- [ ] Weed

> Slugs come at night.

> [!TIP]
> Use sand.

\`\`\`py
print(1)
\`\`\`

---

$$
y = x^2
$$
`;
const weekly = (date: string) =>
  `---\ntitle: Weekly round\ntags: [Boats]\ndate: ${date}\n---\nAll dry on ${date}.\n`;
const files = { 'beans.md': garden, 'w1.md': weekly('2026-01-05'), 'w2.md': weekly('2026-01-12') };

let api: Awaited<ReturnType<typeof notionApi>>;
let pages: Parameters<typeof notionApi>[0];
let directory: string;
let lines: string[];

beforeEach(async () => {
  pages = {};
  lines = [];
  directory = mkdtempSync(join(tmpdir(), 'notes-'));
  write({ ...files, 'tags.json': JSON.stringify(tags) });
  api = await notionApi(pages, { sources });
});
afterEach(() => {
  api.close();
  rmSync(directory, { recursive: true });
});

const write = (contents: Record<string, string>) =>
  Object.entries(contents).forEach(([name, text]) => writeFileSync(join(directory, name), text));

function run(settings: Settings = {}) {
  const retry = { initialRetryDelayMs: 1 };
  const notion = new Client({ auth: 'not-a-token', baseUrl: api.url, retry });
  const log = (line: string) => lines.push(line);
  return importNotes(notion, directory, {
    notes: 'notes',
    tags: 'tags',
    patience: 1,
    log,
    ...settings,
  });
}

const writes = () => api.requests.filter((request) => /^(PATCH|POST) (?!.*query$)/.test(request));
const titleOf = (page: any): string => page.properties.Name.title[0].text.content;
const idOf = (title: string) => Object.keys(pages).find((id) => titleOf(pages[id]) === title)!;
const outline = (blocks: any[]): unknown[] =>
  blocks.map(({ type, children, ...rest }) => {
    const text = rest[type].rich_text?.map((item: any) => item.plain_text).join('') ?? '';
    const own = text ? `${type}: ${text}` : type;
    return children.length > 0 ? [own, outline(children)] : own;
  });
const beans = [
  'paragraph: Sown late, see the plan and another.',
  [
    'bulleted_list_item: Rows',
    [
      [
        'bulleted_list_item: North',
        [
          [
            'bulleted_list_item: Climbing',
            [['bulleted_list_item: Two poles', [['table', ['table_row', 'table_row']]]]],
          ],
          'bulleted_list_item: Dwarf',
        ],
      ],
      'bulleted_list_item: South',
    ],
  ],
  'to_do: Water',
  'to_do: Weed',
  'quote: Slugs come at night.',
  ['callout: Tip', ['paragraph: Use sand.']],
  'code: print(1)',
  'divider',
  'equation',
];

it('makes pages of ordinary blocks with their tags, and does nothing the second time', async () => {
  expect(await run()).toBe(0);
  expect(Object.keys(pages)).toHaveLength(5);
  const page = pages[idOf('Beans: a trial')]!;
  expect(page).toMatchObject({
    icon: { emoji: '🫘' },
    properties: {
      Tags: { relation: [{ id: idOf('Garden') }, { id: idOf('Boats') }] },
      Date: { date: { start: '2026-03-04' } },
    },
  });
  expect(page.properties.Book.files).toHaveLength(1);
  expect(pages[idOf('Garden')]).toMatchObject({
    icon: { emoji: '🌱' },
    properties: { Colour: { rich_text: [{ text: { content: '#5b7f4a' } }] } },
  });
  const written = api.childrenOf(idOf('Beans: a trial'));
  expect(outline(written)).toEqual(beans);
  expect(written.find(({ type }) => type === 'code')!.code.language).toBe('python');

  const before = writes().length;
  expect(await run()).toBe(0);
  expect(writes()).toHaveLength(before);
  expect(lines.slice(-5).every((line) => line.endsWith('is there already'))).toBe(true);
});

it('says what it would do, with a connection and without', async () => {
  expect(await run({ dryRun: true })).toBe(0);
  expect(writes()).toEqual([]);
  expect(lines).toContain('1/5  Tag Garden: would make its page');
  expect(lines.at(-1)).toBe('5/5  Weekly round: would make a page with 1 block');
  expect(await importNotes(undefined, directory, { log: (line) => lines.push(line) })).toBe(0);
  expect(lines.at(-1)).toBe('5/5  Weekly round: 1 block, Boats');
});

it.each([{ carriedOut: true }, { carriedOut: false }])(
  'goes on after a failure inside a page: %o',
  async (kind) => {
    api.fail({
      request: /^PATCH .*\/children$/,
      status: 502,
      code: 'bad_gateway',
      ...kind,
    });
    expect(await run()).toBe(0);
    expect(outline(api.childrenOf(idOf('Beans: a trial')))).toEqual(beans);
  },
);

it('completes a page that was left unfinished, and fills in what is empty', async () => {
  await run();
  const id = idOf('Beans: a trial');
  const page = pages[id]!;
  api.setBody(id, api.childrenOf(id).slice(0, 3));
  Object.assign(page, { icon: null });
  page.properties.Tags.relation = [];
  page.properties.Date.date = null;
  expect(await run({ dryRun: true })).toBe(0);
  expect(lines.at(-3)).toMatch(/would add 7 blocks; would fill in Tags, Date, its icon/);
  expect(await run()).toBe(0);
  expect(outline(api.childrenOf(id))).toEqual(beans);
  expect(page.properties.Tags.relation).toHaveLength(2);
  expect(Object.keys(pages)).toHaveLength(5);
});

it('leaves what people wrote alone', async () => {
  await run();
  const id = idOf('Beans: a trial');
  const mine = [...api.childrenOf(id), block('paragraph', 'My own remark')];
  api.setBody(id, mine);
  pages[id]!.icon = { type: 'emoji', emoji: '🥕' };
  pages[id]!.properties.Tags.relation = [{ id: idOf('Boats') }];
  expect(await run()).toBe(1);
  expect(lines.join('\n')).toMatch(/Beans: a trial: FAILED, its page has other content/);
  expect(api.childrenOf(id)).toEqual(mine);
  expect(await run({ replace: true })).toBe(0);
  expect(outline(api.childrenOf(id))).toEqual(beans);
  expect(pages[id]!.icon.emoji).toBe('🥕');
  expect(pages[id]!.properties.Tags.relation).toHaveLength(1);
});

it('takes a page and a tag that people made for its own', async () => {
  const page = (source: string, title: string, properties = {}) => ({
    in_trash: false,
    icon: null,
    parent: { type: 'data_source_id', data_source_id: source },
    properties: { Name: { type: 'title', title: [richText(title)] }, ...properties },
  });
  pages.tag = page('tags', 'Boats', { Colour: { type: 'rich_text', rich_text: [] } });
  pages.note = page('notes', 'Beans: a trial', {
    Tags: { type: 'relation', relation: [] },
    Date: { type: 'date', date: null },
    Book: { type: 'files', files: [] },
  });
  api.setBody('note', [block('paragraph', '')]);
  expect(await run()).toBe(0);
  expect(Object.keys(pages)).toHaveLength(5);
  expect(pages.tag!.icon.emoji).toBe('⛵');
  expect(outline(api.childrenOf('note').slice(1))).toEqual(beans);
});

it('refuses before writing if the files or the properties are not right', async () => {
  write({
    'beans.md': garden.replace('- Garden', '- Gardn'),
    'w2.md': weekly('2026-01-05'),
    'x.md': 'No front matter',
  });
  const refusal = await run().catch((error: Error) => error.message);
  expect(refusal).toMatch(/beans.md: not in tags.json: Gardn/);
  expect(refusal).toMatch(/w2.md: has the title and date of w1.md/);
  expect(refusal).toMatch(/x.md: it does not begin with front matter/);
  write({ 'beans.md': garden, 'w2.md': weekly('2026-01-12'), 'x.md': weekly('2026-01-19') });
  await expect(run({ tags: 'notes' })).rejects.toThrow('a relation to the data source of tags');
  expect(writes()).toEqual([]);
});

it('stops when the connection has no access', async () => {
  api.fail({ request: /^POST .pages/, status: 403, code: 'restricted_resource' } as never);
  api.fail({ request: /^POST \/v1\/pages$/, status: 403, code: 'restricted_resource' });
  expect(await run()).toBe(5);
  expect(Object.keys(pages)).toHaveLength(0);
});

it('makes a list that starts later an ordinary one', async () => {
  write({ 'w1.md': weekly('2026-01-05') + '\n4. Rope\n5. Tar\n\n   7. Pitch\n' });
  expect(await run()).toBe(0);
  const id = Object.keys(pages).find(
    (id) => pages[id]!.properties.Date?.date?.start === '2026-01-05',
  )!;
  expect(outline(api.childrenOf(id)).slice(1)).toEqual([
    'numbered_list_item: Rope',
    ['numbered_list_item: Tar', ['numbered_list_item: Pitch']],
  ]);
  expect(await run()).toBe(0);
  expect(lines.slice(-5).every((line) => line.endsWith('is there already'))).toBe(true);
});

it('takes a turn for each page it writes, and none for the others', async () => {
  let turns = 0;
  const clock = { now: () => (turns++, 0), sleep: async () => {} };
  const count = async (settings: Settings = {}) => {
    turns = 0;
    await run({ pace: new Pace(undefined, clock), ...settings });
    return turns / 2; // The time is looked at before and after.
  };
  expect(await count({ dryRun: true })).toBe(0);
  expect(await count()).toBe(5);
  expect(await count()).toBe(0);
  const id = idOf('Beans: a trial');
  pages[id]!.icon = null;
  api.setBody(id, api.childrenOf(id).slice(0, 3));
  expect(await count()).toBe(1);
  pages[id]!.properties.Book.files = [];
  expect(await count()).toBe(1);
  expect(pages[id]!.properties.Book.files).toHaveLength(1);
});

it('writes text as Notion takes it', () => {
  const [long] = noteBlocks('😀'.repeat(1500)) as any[];
  expect(long.paragraph.rich_text.map(({ text }: any) => text.content.length)).toEqual([
    2000, 1000,
  ]);
  const [linked] = noteBlocks('[a](other.md) [b](https://example.com)') as any[];
  expect(linked.paragraph.rich_text.map(({ text }: any) => text.link?.url)).toEqual([
    undefined,
    undefined,
    'https://example.com',
  ]);
  expect(() => noteBlocks('![A boat](boat.png)')).toThrow('not on the web');
});

it('keeps a rule that opens the text', () => {
  const note = readNote('---\ntitle: 1984\n---\n---\nText\n');
  expect(note.title).toBe('1984');
  expect(note.blocks.map(({ type }) => type)).toEqual(['divider', 'paragraph']);
});

it('imports the sample notes whole', async () => {
  const samples = resolve(import.meta.dirname, '../../../../packages/notes/fixtures/cabinet');
  const { notes, tags } = readNotes(samples);
  const notion = new Client({ auth: 'not-a-token', baseUrl: api.url });
  const settings = { notes: 'notes', tags: 'tags', log: (line: string) => lines.push(line) };
  expect(await importNotes(notion, samples, settings)).toBe(0);
  expect(Object.keys(pages)).toHaveLength(notes.length + tags.length);
  const before = writes().length;
  expect(await importNotes(notion, samples, settings)).toBe(0);
  expect(writes()).toHaveLength(before);
}, 30_000);
