import { type Block, type Book, type BookEdit, withEdits } from '@turner/core';
import { describe, expect, it } from 'vitest';
import {
  addRow,
  bookOf,
  breakLine,
  caret,
  type Document,
  documentOf,
  type Draft,
  EditLog,
  goOn,
  indent,
  insertDivider,
  insertPieces,
  insertText,
  isPart,
  type Piece,
  remove,
  removeRow,
  RichText,
  splitBlock,
  tab,
  toggleKind,
  withTitle,
} from '../src/index.ts';
import { Desk } from './desk.ts';

const paragraph = (id: string, text: string): Block => ({
  type: 'paragraph',
  id,
  editable: true,
  inlines: text ? [{ text }] : [],
});
const item = (id: string, text: string, ...inside: Block[]) => ({
  id,
  movable: true as const,
  blocks: [paragraph(id, text), ...inside],
});
const bullets = (...items: ReturnType<typeof item>[]): Block => ({
  type: 'list',
  marker: 'bullet',
  items,
});
const everything: Book = {
  meta: { title: 'Garden', author: '', language: 'en' },
  writing: { title: [{ text: 'Garden' }] },
  sections: [
    {
      id: 's',
      kind: 'chapter',
      blocks: [
        paragraph('p', 'Before'),
        bullets(item('a', 'Tools'), item('b', 'Rake', bullets(item('c', 'Red'), item('d', 'Old')))),
        { type: 'divider', id: 'rule' },
        {
          type: 'code',
          id: 'code',
          text: 'let a = 1;\n\nplant(a);',
          language: 'javascript',
          editable: true,
          captionEditable: true,
          caption: [{ text: 'Planting' }],
        },
        {
          type: 'image',
          id: 'image',
          src: 'a.png',
          removable: 'a',
          captionEditable: true,
        },
        paragraph('q', 'Between'),
        {
          type: 'table',
          id: 'table',
          headerRow: true,
          rows: [
            [[{ text: 'Plant' }], [{ text: 'Month' }]],
            [[{ text: 'Fern' }], []],
            [[{ text: 'Odd' }], [{ text: 'row' }]],
          ],
          rowSources: [{ id: 'r0', editable: true }, { id: 'r1', editable: true }, { id: 'r2' }],
        },
        { type: 'callout', id: 'note', icon: '!', blocks: [paragraph('note', 'Water often')] },
        paragraph('z', 'End'),
      ],
    },
  ],
};
const draftOf = (block: string, offset: number, book = everything): Draft => ({
  document: documentOf(book),
  selection: caret(block, offset),
});
const select = (draft: Draft, a: [string, number], b: [string, number]): Draft => ({
  ...draft,
  selection: { anchor: { block: a[0], offset: a[1] }, focus: { block: b[0], offset: b[1] } },
});
const outline = ({ blocks }: Document): string[] =>
  blocks.map(
    (block) =>
      '  '.repeat(block.depth) +
      (block.kind === 'solid' ? `[${block.block.type}]` : `${block.kind}: ${block.text.text}`),
  );
const editsOf = (before: Draft, after: Draft): BookEdit[] =>
  new EditLog(before.document).take(after.document, true);

const HIDDEN = /^(id|movable|editable|captionEditable|removable|icon)$/;

/**
 * What a reader sees, whatever ids there are. Pictures are only counted, as one that comes back can stand on the other
 * side of a text, and lists that follow each other are one.
 */
const seen = (book: Book): unknown => {
  const plain = (key: string, value: unknown) => {
    if (HIDDEN.test(key) || (key === 'caption' && Array.isArray(value) && !value.length))
      return undefined;
    if (key !== 'blocks') return value;
    const joined: Block[] = [];
    for (const block of value as Block[]) {
      const last = joined.at(-1);
      if (block.type === 'image') continue;
      if (block.type === 'list' && last?.type === 'list' && last.marker === block.marker)
        joined[joined.length - 1] = { ...last, items: [...last.items, ...block.items] };
      else joined.push(block);
    }
    return joined;
  };
  const { title } = book.writing ?? {};
  const text = JSON.stringify({ title, sections: book.sections }, plain);
  const pictures = JSON.stringify(book).split('"type":"image"').length - 1;
  return { pictures, ...(JSON.parse(text) as object) };
};
/** As the source takes them, one batch after the other. */
const replayed = (batches: BookEdit[][], book = everything): Book =>
  batches.reduce(
    (before, edits) =>
      withEdits(before, [{ client: 'c', seq: 1, at: '2026-01-01T00:00:00Z', edits }]),
    book,
  );

describe('a book that can be written in all through', () => {
  it('is given back as it was', () => {
    expect(bookOf(documentOf(everything))).toEqual(everything);
  });

  it('has only its texts where the source takes no more', () => {
    const { writing: _, ...older } = everything;
    const { blocks } = documentOf(older);
    expect(blocks.some(isPart)).toBe(false);
    expect(bookOf({ blocks, frame: older })).toEqual(older);
    const desk = new Desk(draftOf('z', 3, older));
    expect(desk.slashLabels('')).not.toContain('Code');
    expect(desk.apply((draft) => toggleKind(draft, 'code')).draft.document.blocks).toEqual(blocks);
  });

  it('can be begun without any text', () => {
    const empty: Book = { ...everything, sections: [] };
    const draft = splitBlock(draftOf('title', 6, empty));
    const book = bookOf(insertText(draft, 'First').document);
    expect(book.sections[0]!.blocks).toMatchObject([{ inlines: [{ text: 'First' }] }]);
    const edits = editsOf(draftOf('title', 6, empty), insertText(draft, 'First'));
    expect(seen(replayed([edits], empty))).toEqual(seen(book));
  });
});

describe('the title', () => {
  it('leads to the first line of the text from its end, and adds nothing', () => {
    const before = draftOf('title', 6);
    const { document, selection } = splitBlock(before);
    expect(document).toBe(before.document);
    expect(selection.focus).toEqual({ block: document.blocks[1]!.id, offset: 0 });
  });

  it('is one line, and the text begins after it', () => {
    let draft = splitBlock(draftOf('title', 3));
    expect(outline(draft.document).slice(0, 3)).toEqual([
      'title: Gar',
      'paragraph: den',
      'paragraph: Before',
    ]);
    expect(bookOf(draft.document).meta.title).toBe('Gar');
    draft = insertPieces(draftOf('title', 6), [
      { kind: 'paragraph', text: RichText.plain(' of') },
      { kind: 'todo', text: RichText.plain('ferns') },
    ]);
    expect(outline(draft.document)[0]).toBe('title: Garden of ferns');
    expect(remove(draftOf('p', 0), -1, 'character').document.blocks).toHaveLength(
      documentOf(everything).blocks.length,
    );
  });
});

describe('code', () => {
  it('has lines of its own, and ends after two empty ones', () => {
    let draft = splitBlock(draftOf('code', 10));
    expect(bookOf(draft.document).sections[0]!.blocks[3]).toMatchObject({
      text: 'let a = 1;\n\n\nplant(a);',
    });
    draft = splitBlock(splitBlock(splitBlock(draftOf('code', 21))));
    expect(outline(draft.document).slice(7, 10)).toEqual([
      'code: let a = 1;\n\nplant(a);',
      'caption: Planting',
      'paragraph: ',
    ]);
  });

  it('is indented by lines', () => {
    const all = select(draftOf('code', 0), ['code', 0], ['code', 21]);
    const inner = tab(all, 1);
    expect(outline(inner.document)[7]).toBe('code:   let a = 1;\n  \n  plant(a);');
    expect(outline(tab(inner, -1).document)[7]).toBe('code: let a = 1;\n\nplant(a);');
  });

  it('is made of paragraphs, and turned back', () => {
    const before = draftOf('q', 2);
    const made = toggleKind(before, 'code');
    const at = made.selection.focus;
    expect(made.document.blocks.find(({ id }) => id === at.block)).toMatchObject({ kind: 'code' });
    expect(editsOf(before, made).map(({ type }) => type)).toEqual(['insert', 'delete']);
    const back = toggleKind(made, 'code');
    expect(outline(back.document)).toEqual(outline(before.document));
  });
});

describe('tables', () => {
  it('are walked through by Tab and Enter, and grow at the end', () => {
    let draft = tab(draftOf('r0/0', 2), 1);
    expect(draft.selection.focus).toEqual({ block: 'r0/1', offset: 5 });
    draft = tab(draft, 1);
    expect(draft.selection.focus.block).toBe('r1/0');
    draft = splitBlock(draftOf('r0/1', 0));
    expect(draft.selection.focus.block).toBe('r1/1');
    draft = insertText(tab(draft, 1), 'New');
    const edits = editsOf(draftOf('p', 0), draft);
    expect(edits).toMatchObject([
      { type: 'insert-row', table: 'table', after: 'r1', cells: [[{ text: 'New' }], []] },
    ]);
  });

  it('take a row where the caret is', () => {
    const before = draftOf('r0/1', 5);
    const desk = new Desk(before).type(' /row');
    expect(desk.slash('row')).toBe(true);
    desk.type('New');
    expect(editsOf(before, desk.draft)).toMatchObject([
      { type: 'cell', id: 'r0', column: 1 },
      { type: 'insert-row', table: 'table', after: 'r0', cells: [[], [{ text: 'New' }]] },
    ]);
    expect(desk.undo().undo().undo().draft.document.blocks).toHaveLength(
      before.document.blocks.length,
    );
  });

  it('lose a row by intent, and no cell otherwise', () => {
    const before = draftOf('r1/0', 0);
    const desk = new Desk(before).apply(removeRow);
    expect(editsOf(before, desk.draft)).toEqual([
      { type: 'delete-row', id: 'r1', table: 'table', base: [[{ text: 'Fern' }], []] },
    ]);
    const emptied = new Desk(select(before, ['q', 0], ['note', 5])).apply((draft) =>
      remove(draft, -1, 'character'),
    );
    expect(outline(emptied.draft.document).slice(11)).toEqual([
      'paragraph: ',
      '[table]',
      'cell: ',
      'cell: ',
      'cell: ',
      'cell: ',
      '[table]',
      'callout:  often',
      'paragraph: End',
    ]);
    expect(desk.undo().draft.document.blocks).toHaveLength(before.document.blocks.length);
  });
});

describe('items of lists', () => {
  it('go into the one before and come out with what follows', () => {
    const desk = new Desk(draftOf('c', 0)).apply((draft) => indent(draft, -1));
    expect(outline(desk.draft.document).slice(2, 6)).toEqual([
      'bullet: Tools',
      'bullet: Rake',
      'bullet: Red',
      '  bullet: Old',
    ]);
    expect(editsOf(draftOf('c', 0), desk.draft)).toEqual([
      { type: 'move', id: 'c', after: 'b', parent: null },
      { type: 'move', id: 'd', after: null, parent: 'c' },
    ]);
    const inner = indent(draftOf('b', 0), 1);
    expect(outline(inner.document).slice(2, 6)).toEqual([
      'bullet: Tools',
      '  bullet: Rake',
      '    bullet: Red',
      '    bullet: Old',
    ]);
    expect(editsOf(draftOf('b', 0), inner)).toEqual([
      { type: 'move', id: 'b', after: null, parent: 'a' },
    ]);
    expect(indent(draftOf('a', 0), 1)).toEqual(draftOf('a', 0));
  });
});

describe('pictures and rules', () => {
  it('go with their caption, and are told of when it is final', () => {
    const before = draftOf('image/caption', 0);
    const log = new EditLog(before.document);
    const after = remove(before, -1, 'character');
    expect(outline(after.document)).not.toContain('[image]');
    expect(log.take(after.document)).toEqual([]);
    expect(log.take(before.document)).toEqual([]);
    expect(log.take(after.document)).toEqual([]);
    expect(log.take(after.document, true)).toEqual([
      { type: 'delete', id: 'image', base: [], seen: 'a' },
    ]);
    expect(log.take(after.document, true)).toEqual([]);
  });

  it('have rules put in at the caret', () => {
    const draft = insertDivider(draftOf('z', 3));
    expect(outline(draft.document).slice(-3)).toEqual([
      'paragraph: End',
      '[divider]',
      'paragraph: ',
    ]);
    expect(editsOf(draftOf('z', 3), draft)).toMatchObject([
      { type: 'insert', kind: 'divider', after: 'z' },
      { type: 'insert', kind: 'paragraph' },
    ]);
  });
});

describe('mentions', () => {
  it('keep what they stand for', () => {
    const mention = { type: 'date', start: '2026-02-24' } as const;
    const text = RichText.of([{ text: '24 February 2026', atom: true, mention }]);
    const { document } = insertText(draftOf('z', 3), text);
    const desk = new Desk({ document, selection: caret('z', 0) }).type('x');
    expect(bookOf(desk.draft.document).sections[0]!.blocks.at(-1)).toMatchObject({
      inlines: [{ text: 'xEnd' }, { text: '24 February 2026', atom: true, mention }],
    });
  });
});

describe('edits', () => {
  it('lead the source to the same book, whatever is done', () => {
    let seed = 11;
    const random = (below: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * below);
    };
    const rounds = Number(process.env.ROUNDS ?? 60);
    for (let round = 0; round < rounds; round++) {
      const desk = new Desk(draftOf('z', 0));
      const read = desk.read('one\n\n- two\n\n# three');
      const code: Piece = { kind: 'code', text: RichText.plain('x\n\ny') };
      let { draft } = desk;
      const log = new EditLog(draft.document);
      const batches: BookEdit[][] = [];
      const done: string[] = [];
      for (let i = 0; i < 40; i++) {
        const texts = draft.document.blocks.filter((block) => block.kind !== 'solid');
        const place = () => {
          const block = texts[random(texts.length)]!;
          const offset = block.text.clear(random(block.text.length + 1), -1);
          return { block: block.id, offset };
        };
        const at = place();
        const selection = { anchor: at, focus: random(3) ? at : place() };
        desk.apply(({ document }) => ({ document, selection }));
        const kinds = ['heading2', 'todo', 'number', 'quote', 'callout', 'code'] as const;
        const words = ['word ', '- ', '## ', '[] ', '**b** ', '1. ', '> '];
        const operations: Record<string, () => unknown> = {
          type: () => desk.type(words[random(words.length)]!),
          slash: () => {
            const query = ['call', 'code', 'div', 'bul', 'row', 'del'][random(6)]!;
            desk.type(`/${query}`).slash(query);
          },
          native: () => desk.deleteSelection(),
          split: () => desk.apply(splitBlock),
          break: () => desk.apply(breakLine),
          back: () => desk.apply((before) => remove(before, -1, 'character')),
          delete: () => desk.apply((before) => remove(before, 1, 'word')),
          kind: () => desk.apply((before) => toggleKind(before, kinds[random(kinds.length)]!)),
          tab: () => desk.apply((before) => tab(before, random(2) ? 1 : -1)),
          rule: () => desk.apply(insertDivider),
          goOn: () => desk.apply(goOn),
          row: () => desk.apply((before) => addRow(before, random(2) > 0)),
          removeRow: () => desk.apply(removeRow),
          pieces: () => desk.apply((before) => insertPieces(before, read)),
          code: () => desk.apply((before) => insertPieces(before, [code, ...read, code])),
          undo: () => desk.undo(),
          undoes: () => desk.undo().undo().undo(),
          redo: () => desk.redo(),
        };
        const names = Object.keys(operations);
        const name = names[random(names.length)]!;
        done.push(`${name} ${JSON.stringify(selection)}`);
        operations[name]!();
        ({ draft } = desk);
        const { focus } = draft.selection;
        const stands = draft.document.blocks.find(({ id }) => id === focus.block)!;
        expect(stands.kind !== 'solid' && focus.offset <= stands.text.length).toBe(true);
        expect(
          documentOf(bookOf(draft.document)).blocks.map(({ id, kind }) => `${kind} ${id}`),
          `${round}: ${done.join('\n')}`,
        ).toEqual(draft.document.blocks.map(({ id, kind }) => `${kind} ${id}`));
        if (random(4) === 0) batches.push(log.take(draft.document));
      }
      batches.push(log.take(draft.document, true));
      expect(seen(replayed(batches)), `${round}: ${done.join('\n')}`).toEqual(
        seen(bookOf(draft.document)),
      );
      for (const block of draft.document.blocks)
        if (block.kind !== 'solid' && block.kind !== 'code')
          expect(block.text.text).not.toMatch(/\n\n/);
    }
  });
});

it('has its former title again if that has been wiped out letter by letter', () => {
  const opened = documentOf(everything);
  const log = new EditLog(opened);
  let book = everything;
  const named = (words: string): Document => {
    const [title, ...others] = opened.blocks;
    return {
      ...opened,
      blocks: [{ ...title, text: RichText.plain(words) } as typeof title & {}, ...others],
    };
  };
  const save = (document: Document) => {
    const edits = log.take(document, true);
    if (edits.length)
      book = withEdits(book, [{ client: 'a', seq: 1, at: '2026-01-01T00:00:00Z', edits }]);
  };
  save(named('G'));
  save(named(''));
  expect(book.meta.title).toBe('G');
  const left = withTitle(named(' '), opened);
  save(left);
  expect(book.meta.title).toBe('Garden');
  expect(bookOf(left).meta.title).toBe('Garden');
  expect(bookOf(withTitle(named('Orchard'), opened)).meta.title).toBe('Orchard');
});
