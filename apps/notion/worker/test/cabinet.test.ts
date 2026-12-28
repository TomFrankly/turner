import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UNFILED_DRAWER } from '../../../../packages/library/src/index.ts';
import { NotionCabinet } from '../block/src/cabinet-source.ts';
import { joined } from '../block/src/follow-rows.ts';
import type { LibraryState } from '../block/src/library-source.ts';

vi.mock('virtual:bundled-books', () => ({ default: {} }));
beforeEach(() => vi.stubGlobal('location', new URL('https://block.example')));
afterEach(() => vi.unstubAllGlobals());

const row = (id: string, title: string, properties: Record<string, object> = {}) => {
  const values: Record<string, object> = {
    title: { type: 'title', title: [{ plainText: title }] },
    ...properties,
  };
  return {
    page: { target: { pageId: id } },
    data: { icon: null, cover: null, getPropertyByKey: (key: string) => values[key] ?? null },
  } as unknown as DataSourceQueryItem;
};
const related = (...ids: string[]) => ({
  tags: { type: 'relation', relation: ids.map((id) => ({ id })) },
});
const rows = (items: DataSourceQueryItem[], hasMore = false) =>
  ({ status: 'success', items, hasMore }) as DataSourceQuerySnapshot;

/** A data source that says what it is told to. */
function fake() {
  let bind: (state: object) => void;
  const queries: Record<string, (snapshot: DataSourceQuerySnapshot) => void> = {};
  const source = {
    subscribe: (listener: typeof bind) => ((bind = listener), () => {}),
    createQuery: ({ sorts }: { sorts: { direction: string }[] }) => ({
      subscribe: ({ onSnapshot }: { onSnapshot: (snapshot: DataSourceQuerySnapshot) => void }) => {
        queries[sorts[0]!.direction] = onSnapshot;
        return () => {};
      },
    }),
  };
  return {
    source: source as unknown as NotionDataSource,
    queries,
    bind: (type: string) => bind({ status: 'success', type }),
  };
}

function open() {
  const [notes, tags] = [fake(), fake()];
  let state: LibraryState | undefined;
  new NotionCabinet(notes.source, tags.source).subscribe((next) => (state = next));
  notes.bind('available');
  tags.bind('available');
  return {
    notes,
    tags,
    ready() {
      if (state?.kind !== 'ready') throw new Error(`It is ${state?.kind}`);
      return state;
    },
    drawers() {
      return this.ready().filing!.drawers.map(({ id, folders }) => [
        id,
        ...folders.flatMap(({ bookIds }) => bookIds),
      ]);
    },
    kind: () => state?.kind,
  };
}

it('files notes by their relations, however the IDs are written, and follows changes', () => {
  const cabinet = open();
  const { notes, tags } = cabinet;
  notes.queries.ascending!(
    rows([row('n1', 'Beans', related('AB12', 'cd-34')), row('n2', 'Loose'), row('n3', 'Kites')]),
  );
  expect(cabinet.kind()).toBe('loading');
  const colour = { colour: { type: 'rich_text', richText: [{ plainText: '#5b7f4a' }] } };
  tags.queries.ascending!(rows([row('ab-12', 'Garden', colour), row('cd34', 'Boats')]));
  expect(cabinet.drawers()).toEqual([
    ['cd34', 'n1'],
    ['ab-12', 'n1'],
    [UNFILED_DRAWER, 'n3', 'n2'],
  ]);
  expect(cabinet.ready().filing!.drawers[1]!.color).toBe('#5b7f4a');
  tags.queries.ascending!(rows([row('ab-12', 'Garden')]));
  expect(cabinet.drawers()).toEqual([
    ['ab-12', 'n1'],
    [UNFILED_DRAWER, 'n3', 'n2'],
  ]);
});

it('passes over tags and relations that the viewer may not see', () => {
  const cabinet = open();
  const hidden = { tags: { type: 'relation', restricted: true, relation: null } };
  cabinet.notes.queries.ascending!(
    rows([
      row('n1', 'One', related('secret', 't')),
      row('n2', 'Two', related('secret')),
      row('n3', 'Three', hidden),
    ]),
  );
  cabinet.tags.queries.ascending!(rows([row('t', 'Garden')]));
  expect(cabinet.drawers()).toEqual([
    ['t', 'n1'],
    [UNFILED_DRAWER, 'n3', 'n2'],
  ]);
  expect(cabinet.ready().untagged).toBeUndefined();
});

it.each([
  ['not_bound', 'unbound'],
  ['unavailable', 'forbidden'],
])('shows the notes without tags that are %s', (type, reason) => {
  const cabinet = open();
  cabinet.notes.queries.ascending!(rows([row('n1', 'One', related('t'))]));
  cabinet.tags.bind(type);
  expect(cabinet.drawers()).toEqual([[UNFILED_DRAWER, 'n1']]);
  expect(cabinet.ready().untagged).toBe(reason);
});

it('says so when the relations lead to other pages than the tags', () => {
  const cabinet = open();
  cabinet.notes.queries.ascending!(rows([row('n1', 'One', related('project'))]));
  cabinet.tags.queries.ascending!(rows([row('t', 'Garden')]));
  expect(cabinet.ready().untagged).toBe('elsewhere');
});

it('asks for the other end of the alphabet when there are too many notes', () => {
  const cabinet = open();
  cabinet.tags.queries.ascending!(rows([]));
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => row(id, id));
  cabinet.notes.queries.ascending!(rows([a!, b!], true));
  expect(cabinet.kind()).toBe('loading');
  cabinet.notes.queries.descending!(rows([d!, c!], true));
  expect(cabinet.ready().books.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd']);
  expect(cabinet.ready().truncated).toBe(true);
  expect(joined(rows([a!, b!], true), rows([c!, b!], true)).hasMore).toBe(false);
});
