import { describe, expect, it } from 'vitest';
import {
  type Block,
  type Book,
  type BookEdit,
  type Inline,
  type ListItem,
  partId,
  planEdits,
  readBatches,
  withEdits,
  writeBatches,
} from '../src/index.ts';

const says = (text: string): Inline[] => (text ? [{ text }] : []);
const p = (id: string, text: string): Block => ({
  type: 'paragraph',
  id,
  editable: true,
  inlines: says(text),
});
const item = (id: string, text: string, ...inside: Block[]): ListItem => ({
  id,
  movable: true,
  blocks: [p(id, text), ...inside],
});
const list = (...items: ListItem[]): Block => ({ type: 'list', marker: 'bullet', items });

const book = (...blocks: Block[]): Book => ({
  meta: { title: 'Notes', author: '', language: 'en' },
  sections: [{ id: 'section-1', kind: 'chapter', blocks }],
  writing: { title: says('Notes') },
});

/** The edits go through the form in which they are sent. */
function after(before: Book, ...edits: BookEdit[]): Book {
  const text = writeBatches([{ client: 'c', seq: 1, at: '2026-05-01T00:00:00Z', edits }]);
  const { batches, others } = readBatches(text);
  expect(others).toEqual([]);
  expect(batches[0]?.edits).toEqual(edits);
  return withEdits(before, batches);
}

const lines = (blocks: readonly Block[], indent = ''): string[] =>
  blocks.flatMap((block): string[] => {
    if (block.type === 'paragraph')
      return [indent + block.inlines.map(({ text }) => text).join('')];
    if (block.type === 'list')
      return block.items.flatMap(({ blocks: [first, ...rest] }) => [
        ...lines([first!], `${indent}- `),
        ...lines(rest, `${indent}  `),
      ]);
    if ('blocks' in block) return lines(block.blocks, `${indent}${block.type}: `);
    return [`${indent}${block.type === 'code' ? block.text : block.type}`];
  });
const linesOf = (value: Book) => lines(value.sections.flatMap(({ blocks }) => blocks));

describe('list items', () => {
  const before = book(list(item('a', 'A'), item('b', 'B', list(item('c', 'C'))), item('d', 'D')));

  it('go in with what is in them, and out again', () => {
    const inside = after(before, { type: 'move', id: 'b', after: null, parent: 'a' });
    expect(linesOf(inside)).toEqual(['- A', '  - B', '    - C', '- D']);
    const out = after(inside, { type: 'move', id: 'c', after: 'a', parent: null });
    expect(linesOf(out)).toEqual(['- A', '  - B', '- C', '- D']);
  });

  it('leave what was put after them where it is', () => {
    const edits: BookEdit[] = [
      { type: 'insert', id: 'new-1', after: 'd', parent: null, kind: 'bullet', inlines: says('N') },
      { type: 'move', id: 'd', after: null, parent: 'a' },
    ];
    expect(linesOf(after(before, ...edits))).toEqual(['- A', '  - D', '- B', '  - C', '- N']);
  });

  it('are put in where they were moved to before anyone else knew of them', () => {
    const insert = { type: 'insert', kind: 'bullet', parent: null } as const;
    const edits: BookEdit[] = [
      { ...insert, id: 'new-1', after: 'd', inlines: says('N') },
      { ...insert, id: 'new-2', after: 'new-1', inlines: says('O') },
      { type: 'move', id: 'new-2', after: null, parent: 'new-1' },
      { type: 'move', id: 'new-1', after: null, parent: 'd' },
    ];
    expect(linesOf(after(before, ...edits)).slice(-3)).toEqual(['- D', '  - N', '    - O']);
    expect(planEdits(edits, (id) => id).steps.map(({ type }) => type)).toEqual([
      'insert',
      'insert',
    ]);
  });

  it('stay if the source cannot move them, or into themselves', () => {
    const fixed = book(list(item('a', 'A'), { id: 'b', blocks: [p('b', 'B')] }));
    const move: BookEdit = { type: 'move', id: 'b', after: null, parent: 'a' };
    expect(linesOf(after(fixed, move))).toEqual(['- A', '- B']);
    expect(linesOf(after(before, { ...move, parent: 'c' }))).toEqual(linesOf(before));
  });
});

describe('tables', () => {
  const table: Block = {
    type: 'table',
    id: 't',
    rows: [
      [says('Name'), says('Tide')],
      [says('Whitby'), says('5.1')],
    ],
    rowSources: [
      { id: 'r1', editable: true },
      { id: 'r2', editable: true },
    ],
  };
  const cells = (value: Book) =>
    value.sections[0]!.blocks.flatMap((block) =>
      block.type === 'table'
        ? block.rows.map((row) =>
            row.map((cell) => cell.map(({ text }) => text).join('')).join('|'),
          )
        : lines([block]),
    );
  const cell = (id: string, column: number, base: string, text: string): BookEdit => ({
    type: 'cell',
    id,
    column,
    base: says(base),
    inlines: says(text),
  });

  it('take cells and rows', () => {
    const edits: BookEdit[] = [
      cell('r2', 1, '5.1', '5.2'),
      { type: 'insert-row', id: 'new-1', table: 't', after: 'r1', cells: [says('Hull')] },
      cell('new-1', 1, '', '6.0'),
    ];
    const next = after(book(table), ...edits);
    expect(cells(next)).toEqual(['Name|Tide', 'Hull|6.0', 'Whitby|5.2']);
    const base = [says('Whitby'), says('5.2')];
    const less = after(next, { type: 'delete-row', id: 'r2', table: 't', base });
    expect(cells(less)).toEqual(['Name|Tide', 'Hull|6.0']);
    expect(cells(book(table))).toEqual(['Name|Tide', 'Whitby|5.1']);
  });

  it('keep what the source says where the reader had something else', () => {
    const next = after(book(table), cell('r2', 1, '4.0', '4.1'));
    expect(cells(next)).toEqual(['Name|Tide', 'Whitby|5.1', '4.1']);
    const resolve = (id: string) => (id === partId('r2', 1) ? 'made' : id);
    const plan = planEdits([cell('r2', 1, '4.1', '4.2')], resolve);
    expect([...plan.texts.keys()]).toEqual(['made']);
    expect(plan.cells.size).toBe(0);
  });
});

it('changes code, captions and the title, and takes pictures and rules away', () => {
  const before = book(
    { type: 'code', id: 'c', text: 'let a;', language: 'javascript', editable: true },
    { type: 'image', id: 'i', src: 'i.png', captionEditable: true, removable: 'one' },
    { type: 'image', id: 'j', src: 'j.png', captionEditable: true, removable: 'two' },
    { type: 'divider', id: 'd' },
  );
  const next = after(
    before,
    { type: 'code', id: 'c', base: 'let a;', text: 'let b;', language: 'typescript' },
    { type: 'caption', id: 'i', base: [], inlines: says('The harbour') },
    { type: 'delete', id: 'j', base: [], seen: 'two' },
    { type: 'delete', id: 'd', base: [] },
    { type: 'title', id: 'title', base: says('Notes'), inlines: says('Tides') },
    { type: 'insert', id: 'new-1', after: 'i', parent: null, kind: 'divider' },
    {
      type: 'insert',
      id: 'new-2',
      after: 'new-1',
      parent: null,
      kind: 'callout',
      inlines: says('Mind'),
    },
  );
  expect(next.meta.title).toBe('Tides');
  expect(next.sections[0]!.blocks).toMatchObject([
    { type: 'code', text: 'let b;', language: 'typescript' },
    { type: 'image', id: 'i', caption: says('The harbour') },
    { type: 'divider', id: 'new-1' },
    { type: 'callout', blocks: [{ inlines: says('Mind') }] },
  ]);
  const other = after(before, { type: 'delete', id: 'j', base: [], seen: 'one' });
  expect(other.sections[0]!.blocks).toHaveLength(4);
});

describe('blocks that are put in and taken out again', () => {
  const add = (id: string, after: string | null, parent: string | null = null): BookEdit => ({
    type: 'insert',
    id: `new-${id}`,
    after,
    parent,
    kind: 'bullet',
    inlines: says(id),
  });

  it('leave the others in their order', () => {
    const edits = [add('X', 't'), add('Y', 't'), add('Z', 'new-X')];
    const gone: BookEdit = { type: 'delete', id: 'new-X', base: says('X') };
    const before = book(list(item('t', 'T'), item('u', 'U')));
    expect(linesOf(after(before, ...edits, gone))).toEqual(['- T', '- Y', '- Z', '- U']);
    const moved: BookEdit = { type: 'move', id: 'new-X', after: null, parent: 'u' };
    const lines = linesOf(after(before, ...edits, moved));
    expect(lines).toEqual(['- T', '- Y', '- Z', '- U', '  - X']);
  });

  it('do so also if what they came after has been moved away', () => {
    const before = book(list(item('s', 'S'), item('t', 'T'), item('u', 'U')));
    const edits: BookEdit[] = [
      add('X', 't'),
      { type: 'move', id: 't', after: null, parent: 's' },
      add('Z', 'new-X'),
      { type: 'delete', id: 'new-X', base: says('X') },
    ];
    expect(linesOf(after(before, ...edits))).toEqual(['- S', '  - T', '- Z', '- U']);
  });
});

it('puts new items into a paragraph that has become one', () => {
  const next = after(
    book(p('b', 'B')),
    { type: 'kind', id: 'b', base: 'paragraph', kind: 'bullet' },
    { type: 'insert', id: 'new-1', after: null, parent: 'b', kind: 'bullet', inlines: says('N') },
  );
  expect(linesOf(next)).toEqual(['- B', '  - N']);
});

it('moves an item out before it becomes a paragraph', () => {
  const next = after(
    book(list(item('a', 'A', list(item('b', 'B'))))),
    { type: 'move', id: 'b', after: 'a', parent: null },
    { type: 'kind', id: 'b', base: 'bullet', kind: 'paragraph' },
  );
  expect(linesOf(next)).toEqual(['- A', 'B']);
});

it('leaves nothing of new code that was deleted again', () => {
  const code = { type: 'insert', id: 'new-1', after: 'a', parent: null, kind: 'code' } as const;
  const next = after(
    book(p('a', 'A')),
    { ...code, text: 'x' },
    { type: 'caption', id: 'new-1', base: [], inlines: says('Planting') },
    { type: 'delete', id: 'new-1', base: says('x') },
  );
  expect(linesOf(next)).toEqual(['A']);
});

it('reads batches with mentions, and none with what it does not know', () => {
  const mention: Inline = {
    text: 'today',
    atom: true,
    mention: { type: 'date', start: '2026-05-01T09:30', timeZone: 'Europe/London' },
  };
  const next = after(book(p('a', 'A')), {
    type: 'text',
    id: 'a',
    base: says('A'),
    inlines: [mention],
  });
  expect(next.sections[0]!.blocks[0]).toMatchObject({ inlines: [mention] });
  const line = '{"turner":1,"client":"c","seq":1,"at":"","edits":[{"type":"fold","id":"a"}]}';
  expect(readBatches(line).batches).toEqual([]);
});
