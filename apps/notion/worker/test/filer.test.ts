import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';
import {
  planEdits,
  readBatches,
  withEdits,
  type Book,
  type BookEdit,
  type Inline,
} from '@turner/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  documentOf,
  EditLog,
  insertText,
  splitBlock,
} from '../../../../packages/editing/src/index.ts';
import { NotionCabinet } from '../block/src/cabinet-source.ts';
import type { LibraryState } from '../block/src/library-source.ts';
import { today } from '../block/src/new-rows.ts';

vi.mock('virtual:bundled-books', () => ({ default: {} }));

/** What Notion does with the next request to add a page. */
const notion = vi.hoisted(() => ({
  createPage: (_: any): unknown => undefined,
  requests: [] as {
    parent: { getKey(): string };
    properties: Record<string, any>;
    icon?: object;
  }[],
}));
vi.mock('@notionhq/custom-blocks/pages', () => ({
  createPage: async (request: (typeof notion.requests)[number]) => {
    notion.requests.push(request);
    return notion.createPage(request);
  },
}));

const kept = new Map<string, string>();
beforeEach(() => {
  vi.stubGlobal('location', new URL('https://block.example'));
  vi.stubGlobal('localStorage', {
    get length() {
      return kept.size;
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  notion.requests.length = 0;
});
afterEach(() => {
  kept.clear();
  vi.unstubAllGlobals();
});

type Values = Record<string, any>;
const titled = (text: string) => ({ type: 'title', title: [{ plainText: text }] });
const failed = (code: string) => ({ status: 'error', error: { code, message: code } });
const columnsOf = {
  notes: { title: 'title', tags: 'relation', date: 'date', book: 'files', edits: 'rich_text' },
  tags: { title: 'title', colour: 'rich_text' },
};

/** A data source with rows that can be read and changed, whose queries answer when they are told to. */
function database(key: keyof typeof columnsOf, columns: Values = columnsOf[key]) {
  const rows = new Map<string, Values>();
  let bind: (state: object) => void = () => {};
  let answer: (snapshot: DataSourceQuerySnapshot) => void = () => {};
  let failure: string | undefined;
  const page = (pageId: string) => ({
    target: { pageId },
    get: async () => ({ status: 'success', data: dataOf(pageId) }),
    updateByKey: async ({ properties, icon }: { properties?: Values; icon?: object }) => {
      if (failure) return failed(failure);
      Object.assign(rows.get(pageId)!, properties, icon && { icon });
      return { status: 'success' };
    },
  });
  const dataOf = (id: string) => {
    const values = { ...rows.get(id) };
    return {
      icon: values.icon ?? null,
      cover: null,
      getPropertyByKey: (key: string) => values[key] ?? null,
    };
  };
  const source = {
    getKey: () => key,
    page,
    subscribe: (listener: typeof bind) => ((bind = listener), () => {}),
    createQuery: () => ({
      subscribe: ({ onSnapshot }: { onSnapshot: typeof answer }) => (
        (answer = onSnapshot),
        () => {}
      ),
    }),
  };
  return {
    source: source as unknown as NotionDataSource,
    rows,
    fail: (code?: string) => (failure = code),
    bind: () =>
      bind({
        status: 'success',
        type: 'available',
        getPropertyByKey: (key: string) => (columns[key] ? { type: columns[key] } : null),
      }),
    tell(hasMore = false) {
      const items = [...rows.keys()].map((id) => ({ page: page(id), data: dataOf(id) }));
      answer({ status: 'success', items: items as unknown as DataSourceQueryItem[], hasMore });
    },
  };
}

function open(columns?: Values) {
  const [notes, tags] = [database('notes', columns), database('tags')];
  tags.rows.set('garden', { title: titled('Garden') });
  notes.rows.set('beans', { title: titled('Beans'), tags: { type: 'relation', relation: [] } });
  let count = 0;
  notion.createPage = ({ parent, properties, icon }: (typeof notion.requests)[number]) => {
    const id = `made-${++count}`;
    const into = parent.getKey() === 'notes' ? notes : tags;
    const empty = { edits: { type: 'rich_text', richText: [] } };
    into.rows.set(id, { ...(into === notes && empty), ...structuredClone(properties), icon });
    return { status: 'success', page: { target: { pageId: id } } };
  };
  const cabinet = new NotionCabinet(notes.source, tags.source);
  let state: LibraryState | undefined;
  let told = 0;
  cabinet.subscribe((next) => {
    state = next;
    told++;
  });
  for (const each of [notes, tags]) {
    each.bind();
    each.tell();
  }
  const drawers = () =>
    state?.kind === 'ready'
      ? state.filing!.drawers.map(({ title, folders }) => [
          title,
          ...folders.flatMap(({ bookIds }) => bookIds),
        ])
      : state?.kind;
  const icons = () =>
    state?.kind === 'ready' ? state.filing!.drawers.map(({ icon }) => icon ?? null) : state?.kind;
  return { cabinet, notes, tags, drawers, icons, told: () => told };
}

const wordsOf = (book: Book): string[] =>
  book.sections.flatMap(({ blocks }) =>
    blocks.map((block) => (block.type === 'paragraph' ? textOf(block.inlines) : block.type)),
  );
const textOf = (inlines: readonly Inline[]) => inlines.map(({ text }) => text).join('');

it('adds a note to a drawer, there at once and once', async () => {
  const { cabinet, notes, drawers } = open();
  const made = await cabinet.filer.createNote!({
    title: ' Kites ',
    tagIds: ['garden'],
    color: '#2f5a6b',
  });
  // Notes have no column for a colour here.
  expect(Object.keys(notion.requests[0]!.properties).sort()).toEqual(['date', 'tags', 'title']);
  expect(notion.requests[0]!.properties.date.date).toEqual({ start: today() });
  expect(made).toMatchObject({ id: 'made-1', title: 'Kites', readable: true });
  const there = [
    ['Garden', 'made-1'],
    ['Unfiled', 'beans'],
  ];
  expect(drawers()).toEqual(there);
  notes.tell();
  expect(drawers()).toEqual(there);
  notes.rows.delete('made-1');
  notes.tell();
  expect(drawers()).toEqual([['Garden'], ['Unfiled', 'beans']]);
});

it('has a new note read and written in before it is published, and finds it so later', async () => {
  const { cabinet, notes } = open();
  await cabinet.filer.createNote!({ title: 'Kites', tagIds: [] });
  const book = await cabinet.loadBook('made-1');
  expect(book.meta.title).toBe('Kites');
  expect(wordsOf(book)).toEqual(['']);

  const document = documentOf(book);
  const log = new EditLog(document);
  const at = { block: document.blocks.at(-1)!.id, offset: 0 };
  let draft = insertText({ document, selection: { anchor: at, focus: at } }, 'Dear diary');
  cabinet.saver('made-1')!.save(log.take(draft.document));
  draft = insertText(splitBlock(draft), 'More');
  cabinet.saver('made-1')!.save(log.take(draft.document));
  await vi.waitFor(() => expect(batchesIn(notes.rows.get('made-1')!)).toHaveLength(2));

  // Whoever publishes the page knows no more than that it is blank.
  const edits = batchesIn(notes.rows.get('made-1')!).flatMap(({ edits }) => edits);
  expect(planEdits(edits, (id) => id).steps).toHaveLength(2);
  const blank: Book = { meta: book.meta, writing: { title: [{ text: 'Kites' }] }, sections: [] };
  const batches = batchesIn(notes.rows.get('made-1')!);
  expect(wordsOf(withEdits(blank, batches))).toEqual(['Dear diary', 'More']);

  expect(wordsOf(await cabinet.loadBook('made-1'))).toEqual(['Dear diary', 'More']);
  // Another visit, which has a name of its own.
  vi.resetModules();
  const other = await import('../block/src/cabinet-source.ts');
  const later = new other.NotionCabinet(notes.source, database('tags').source);
  later.subscribe(() => {});
  notes.bind();
  notes.tell();
  expect(wordsOf(await later.loadBook('made-1'))).toEqual(['Dear diary', 'More']);
  // Of others that have no text yet, it is not known that there is none.
  await expect(later.loadBook('beans')).rejects.toThrow('no text');
  expect(later.saver('beans')).toBeUndefined();
});

const batchesIn = ({
  edits,
}: Values): { edits: BookEdit[] }[] & ReturnType<typeof readBatches>['batches'] =>
  readBatches(edits.richText.map((item: { plainText: string }) => item.plainText).join('')).batches;

it('adds a drawer, and gives one another title', async () => {
  const { cabinet, tags, drawers } = open();
  const tag = await cabinet.filer.createTag!({ title: 'Boats', color: '#5b7f4a' });
  expect(tag).toEqual({ id: 'made-1', title: 'Boats', color: '#5b7f4a' });
  await cabinet.filer.renameTag!('garden', 'Allotment');
  // The last answer still has the former title.
  expect(drawers()).toEqual([['Allotment'], ['Boats'], ['Unfiled', 'beans']]);
  tags.tell();
  tags.rows.get('garden')!.title = titled('Garden');
  tags.tell();
  expect(drawers()).toEqual([['Boats'], ['Garden'], ['Unfiled', 'beans']]);
});

it('follows several titles in a row to the last, and then what is changed in Notion', async () => {
  const { cabinet, tags, drawers } = open();
  const title = () => (drawers() as string[][])[0]![0];
  await cabinet.filer.renameTag!('garden', 'Allotment');
  await cabinet.filer.renameTag!('garden', 'Plot');
  for (const [answer, shown] of [
    ['Garden', 'Plot'],
    ['Allotment', 'Plot'],
    ['Plot', 'Plot'],
    ['Garden', 'Garden'],
  ]) {
    tags.rows.get('garden')!.title = titled(answer!);
    tags.tell();
    expect(title()).toBe(shown);
  }
});

it('gives a drawer an icon, in the place of a picture too', async () => {
  const { cabinet, tags, icons } = open();
  const picture = (signature: string) => ({
    type: 'external',
    external: { url: `https://block.example/a.png?${signature}` },
  });
  const garden = tags.rows.get('garden')!;
  garden.icon = picture('1');
  tags.tell();
  expect(icons()).toEqual([{ url: 'https://block.example/a.png?1' }, null]);
  await cabinet.filer.setTagIcon!('garden', '🌱');
  expect(garden.icon).toEqual({ type: 'emoji', emoji: '🌱' });
  expect(icons()).toEqual([{ emoji: '🌱' }, null]);
  // An answer that is late, one that is not, and a change in Notion.
  garden.icon = picture('1');
  tags.tell();
  expect(icons()).toEqual([{ emoji: '🌱' }, null]);
  garden.icon = { type: 'emoji', emoji: '🌱' };
  tags.tell();
  garden.icon = { type: 'emoji', emoji: '🥕' };
  tags.tell();
  expect(icons()).toEqual([{ emoji: '🥕' }, null]);
});

it('keeps a title and an icon that are changed together', async () => {
  const { cabinet, drawers, icons } = open();
  const { renameTag, setTagIcon } = cabinet.filer;
  await Promise.all([renameTag!('garden', 'Plot'), setTagIcon!('garden', '🌱')]);
  expect(drawers()).toEqual([['Plot'], ['Unfiled', 'beans']]);
  expect(icons()).toEqual([{ emoji: '🌱' }, null]);
});

it('adds a drawer with an icon', async () => {
  const { cabinet, icons } = open();
  const tag = await cabinet.filer.createTag!({ title: 'Boats', icon: '⛵' });
  expect(tag).toMatchObject({ title: 'Boats', icon: { emoji: '⛵' } });
  expect(notion.requests[0]!.icon).toEqual({ type: 'emoji', emoji: '⛵' });
  expect(icons()).toEqual([{ emoji: '⛵' }, null, null]);
});

it('withdraws what is refused, and only that', async () => {
  const { cabinet, tags, told } = open();
  notion.createPage = () => failed('grant_required');
  const before = told();
  await expect(cabinet.filer.createNote!({ title: 'Kites', tagIds: [] })).rejects.toThrow(
    'not been allowed',
  );
  expect(cabinet.filer.createNote).toBeUndefined();
  expect(told()).toBeGreaterThan(before);
  expect(cabinet.filer.createTag).toBeDefined();
  tags.fail('permission_denied');
  await expect(cabinet.filer.renameTag!('garden', 'Allotment')).rejects.toThrow(
    'not add or change',
  );
  expect(cabinet.filer.renameTag).toBeUndefined();
  expect(cabinet.filer.setTagIcon).toBeDefined();
  await expect(cabinet.filer.setTagIcon!('garden', '🌱')).rejects.toThrow('not add or change');
  expect(cabinet.filer.setTagIcon).toBeUndefined();
});

it('does not say that a note was not made when that is not known', async () => {
  const { cabinet } = open();
  notion.createPage = () => failed('request_timeout');
  await expect(cabinet.filer.createNote!({ title: 'Kites', tagIds: [] })).rejects.toThrow(
    'may not have been saved',
  );
  expect(cabinet.filer.createNote).toBeDefined();
});

it('offers no new notes where they could not be written in', () => {
  const { edits: _, ...others } = columnsOf.notes;
  expect(open(others).cabinet.filer.createNote).toBeUndefined();
});
