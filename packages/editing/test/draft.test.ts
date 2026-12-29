import type { Block, Book, BookEdit, Inline } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { piecesFromText, textFromPieces } from '../src/clipboard.ts';
import {
  bookOf,
  breakLine,
  caret,
  type Document,
  documentOf,
  type Draft,
  EditLog,
  insertPieces,
  insertText,
  isWritable,
  moved,
  remove,
  selectedPieces,
  shortcut,
  splitBlock,
  toggleKind,
  toggleStyle,
  toggleTodo,
} from '../src/index.ts';

const paragraph = (id: string, text: string | Inline[]): Block => ({
  type: 'paragraph',
  id,
  editable: true,
  inlines: typeof text === 'string' ? (text ? [{ text }] : []) : text,
});
const image: Block = { type: 'image', id: 'image', image: { src: 'a.png' } } as unknown as Block;
const bookWith = (...blocks: Block[]): Book =>
  ({
    meta: { title: 'Notes' },
    sections: [{ id: 's', kind: 'chapter', blocks }],
  }) as unknown as Book;

const draftOf = (book: Book, block: string, offset: number): Draft => ({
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
      (block.kind === 'solid' ? '[solid]' : `${block.kind}: ${block.text.text}`),
  );
const type = (draft: Draft, words: string): Draft => {
  for (const character of words) {
    draft = insertText(draft, character);
    if (character === ' ') draft = shortcut(draft) ?? draft;
  }
  return draft;
};

const nested = bookWith(
  { type: 'heading', id: 'h', level: 1, editable: true, inlines: [{ text: 'Garden' }] },
  paragraph('p', [
    { text: 'Water the ' },
    { text: 'ferns', styles: ['bold'] },
    { text: ' with ' },
    { text: '@Ada', atom: true },
  ]),
  {
    type: 'list',
    marker: 'todo',
    items: [
      {
        id: 'a',
        checked: true,
        blocks: [
          paragraph('a', 'Seeds'),
          {
            type: 'list',
            marker: 'bullet',
            items: [{ id: 'b', blocks: [paragraph('b', 'Peas')] }],
          },
        ],
      },
      { id: 'c', checked: false, blocks: [paragraph('c', 'Soil')] },
    ],
  },
  image,
  { type: 'quote', id: 'q', blocks: [paragraph('q', 'Grow slowly')] },
  {
    type: 'list',
    marker: 'number',
    start: 4,
    items: [{ id: 'n', blocks: [paragraph('n', 'Rake')] }],
  },
  paragraph('z', 'End'),
);

describe('a document', () => {
  it('gives back the book it was made of', () => {
    expect(bookOf(documentOf(nested))).toEqual(nested);
  });

  it('cannot be written in where blocks have no source', () => {
    expect(isWritable(bookWith({ type: 'paragraph', inlines: [{ text: 'Call me' }] }))).toBe(false);
    expect(isWritable(nested)).toBe(true);
  });
});

describe('writing', () => {
  it('takes on the marks around it, but not a mention’s', () => {
    let draft = insertText(draftOf(nested, 'p', 15), '!');
    expect(draft.document.blocks[1]).toMatchObject({
      text: { text: 'Water the ferns! with @Ada' },
    });
    draft = insertText({ ...draft, selection: caret('p', 26) }, ' too');
    const [, block] = bookOf(draft.document).sections[0]!.blocks;
    expect((block as { inlines: Inline[] }).inlines).toEqual([
      { text: 'Water the ' },
      { text: 'ferns!', styles: ['bold'] },
      { text: ' with ' },
      { text: '@Ada', atom: true },
      { text: ' too' },
    ]);
  });

  it('passes over whole characters, mentions and pictures', () => {
    const draft = draftOf(nested, 'p', 0);
    expect(moved(draft.document, { block: 'p', offset: 25 }, -1, 'character').offset).toBe(21);
    expect(moved(draft.document, { block: 'c', offset: 4 }, 1, 'character').block).toBe('q');
    const flags = draftOf(bookWith(paragraph('p', 'a👩‍👩‍👧é')), 'p', 9);
    expect(remove(flags, -1, 'character').document.blocks[0]).toMatchObject({
      text: { text: 'aé' },
    });
  });

  it('ends paragraphs and lists as word processors do', () => {
    let draft = splitBlock(draftOf(nested, 'c', 2));
    expect(outline(draft.document).slice(4, 6)).toEqual(['todo: So', 'todo: il']);
    draft = splitBlock(draftOf(nested, 'h', 6));
    expect(outline(draft.document).slice(0, 2)).toEqual(['heading1: Garden', 'paragraph: ']);
    draft = splitBlock(splitBlock(draftOf(nested, 'c', 4)));
    expect(outline(draft.document).slice(4, 6)).toEqual(['todo: Soil', 'paragraph: ']);
    // The text keeps its id, so that nothing linked to it is lost.
    draft = splitBlock(draftOf(nested, 'z', 0));
    expect(draft.document.blocks.at(-1)).toMatchObject({ id: 'z', text: { text: 'End' } });
  });

  it('leaves what is nested where it was', () => {
    const draft = splitBlock(draftOf(nested, 'a', 2));
    expect(outline(draft.document).slice(2, 5)).toEqual([
      'todo: Se',
      '  todo: eds',
      '  bullet: Peas',
    ]);
    expect(remove(draftOf(nested, 'a', 0), -1, 'character').document.blocks).toHaveLength(9);
  });

  it('joins paragraphs, and stops at pictures', () => {
    let draft = remove(draftOf(nested, 'p', 0), -1, 'character');
    expect(outline(draft.document)[0]).toBe('heading1: GardenWater the ferns with @Ada');
    expect(draft.selection.focus).toEqual({ block: 'h', offset: 6 });
    draft = remove(remove(draftOf(nested, 'q', 0), -1, 'character'), -1, 'character');
    expect(outline(draft.document)[5]).toBe('[solid]');
    expect(draft.selection.focus).toEqual({ block: 'c', offset: 4 });
  });

  it('never deletes a picture or an item whose nested blocks stay', () => {
    let draft = remove(select(draftOf(nested, 'p', 0), ['p', 5], ['z', 1]), -1, 'character');
    expect(outline(draft.document)).toEqual([
      'heading1: Garden',
      'paragraph: Water',
      '[solid]',
      'paragraph: nd',
    ]);
    draft = remove(select(draftOf(nested, 'p', 0), ['p', 5], ['b', 2]), -1, 'character');
    expect(outline(draft.document).slice(1, 3)).toEqual(['paragraph: Wateras', 'todo: Soil']);
    draft = remove(select(draftOf(nested, 'p', 0), ['p', 5], ['a', 2]), -1, 'character');
    expect(outline(draft.document).slice(1, 4)).toEqual([
      'paragraph: Water',
      'todo: eds',
      '  bullet: Peas',
    ]);
  });

  it('never leaves an empty line in a paragraph', () => {
    let draft = draftOf(bookWith(paragraph('p', 'one')), 'p', 3);
    draft = breakLine(insertText(breakLine(draft), 'two'));
    expect(draft.document.blocks).toHaveLength(1);
    draft = breakLine(draft);
    expect(outline(draft.document)).toEqual(['paragraph: one\ntwo', 'paragraph: ']);
    draft = select(draft, ['p', 4], ['p', 7]);
    draft = insertText(remove(draft, -1, 'character'), 'x\ny');
    draft = remove(select(draft, ['p', 4], ['p', 5]), -1, 'character');
    expect(outline(draft.document)[0]).toBe('paragraph: one\ny');
  });

  it('knows what is typed for a list, a heading or a to-do', () => {
    const empty = draftOf(bookWith(paragraph('p', '')), 'p', 0);
    expect(outline(type(empty, '- milk').document)).toEqual(['bullet: milk']);
    expect(outline(type(empty, '## Plan').document)).toEqual(['heading2: Plan']);
    expect(type(empty, '[x] done').document.blocks[0]).toMatchObject({
      kind: 'todo',
      checked: true,
    });
    expect(outline(type(empty, 'a - b').document)).toEqual(['paragraph: a - b']);
  });

  it('puts styles on and takes them off, also before there is text', () => {
    let draft = select(draftOf(nested, 'p', 0), ['p', 6], ['p', 15]);
    draft = toggleStyle(draft, 'bold');
    expect(selectedPieces(draft)[0]!.text.toInlines()).toEqual([
      { text: 'the ferns', styles: ['bold'] },
    ]);
    draft = toggleStyle(draft, 'bold');
    expect(selectedPieces(draft)[0]!.text.toInlines()).toEqual([{ text: 'the ferns' }]);
    draft = insertText(toggleStyle(draftOf(nested, 'z', 3), 'italic'), 'ing');
    const last = bookOf(draft.document).sections[0]!.blocks.at(-1);
    expect(last).toMatchObject({ inlines: [{ text: 'End' }, { text: 'ing', styles: ['italic'] }] });
  });

  it('pastes several paragraphs into one', () => {
    const pieces = piecesFromText('first\r\n\r\n- second\n- [x] third');
    const draft = insertPieces(draftOf(nested, 'z', 1), pieces);
    expect(outline(draft.document).slice(-3)).toEqual([
      'paragraph: Efirst',
      'bullet: second',
      'todo: thirdnd',
    ]);
    const all = select(draft, ['z', 0], [draft.selection.focus.block, 7]);
    expect(textFromPieces(selectedPieces(all))).toBe('Efirst\n- second\n- [x] thirdnd');
  });
});

/** Carries edits out as the source of a book would, being as strict about them. */
class Source {
  blocks: { id: string; parent: string | null; kind: string; text: string; checked?: boolean }[] =
    [];
  readonly #used = new Set<string>();

  constructor(document: Document) {
    const parents: (string | null)[] = [null];
    for (const block of document.blocks) {
      parents[block.depth + 1] = block.id;
      this.#used.add(block.id);
      const { id, kind, checked } = block;
      const text = block.kind === 'solid' ? '' : JSON.stringify(block.text.toInlines());
      this.blocks.push({
        id,
        parent: parents[block.depth]!,
        kind,
        text,
        ...(checked !== undefined && { checked }),
      });
    }
  }

  #find(id: string) {
    const block = this.blocks.find((other) => other.id === id);
    if (!block) throw new Error(`No block ${id}`);
    return block;
  }

  apply(edit: BookEdit): void {
    if (edit.type === 'insert') {
      if (this.#used.has(edit.id)) throw new Error(`${edit.id} was used before`);
      this.#used.add(edit.id);
      const { id, parent, kind, checked } = edit;
      if (parent !== null) this.#find(parent);
      if (edit.after !== null && this.#find(edit.after).parent !== parent)
        throw new Error('Not a sibling');
      const text = JSON.stringify(edit.inlines);
      const at =
        edit.after === null ? (parent ? this.#index(parent) + 1 : 0) : this.#end(edit.after);
      this.blocks.splice(at, 0, {
        id,
        parent,
        kind,
        text,
        ...(checked !== undefined && { checked }),
      });
      return;
    }
    const block = this.#find(edit.id);
    if (edit.type === 'delete') {
      expect(this.blocks.some(({ parent }) => parent === edit.id)).toBe(false);
      this.blocks.splice(this.blocks.indexOf(block), 1);
    } else if (edit.type === 'text') {
      expect(words(edit.base)).toBe(words(JSON.parse(block.text) as Inline[]));
      block.text = JSON.stringify(edit.inlines);
    } else if (edit.type === 'kind') {
      expect(edit.base).toBe(block.kind);
      block.kind = edit.kind;
      if (edit.kind === 'todo') block.checked = false;
      else delete block.checked;
    } else block.checked = edit.checked;
  }

  #index(id: string): number {
    return this.blocks.findIndex((block) => block.id === id);
  }

  /** After a block and all that is in it. */
  #end(id: string): number {
    const inside = new Set([id]);
    let at = this.#index(id) + 1;
    while (this.blocks[at] && inside.has(this.blocks[at]!.parent ?? ''))
      inside.add(this.blocks[at++]!.id);
    return at;
  }

  outline(): string[] {
    const depth = new Map<string | null, number>([[null, 0]]);
    return this.blocks.map(({ id, parent, kind, text, checked }) => {
      depth.set(id, depth.get(parent)! + 1);
      const own = kind === 'solid' ? '' : words(JSON.parse(text) as Inline[]);
      return `${depth.get(parent)} ${kind} ${checked ?? ''} ${own}`;
    });
  }
}
const words = (inlines: Inline[]) =>
  inlines.map((run) => run.text + (run.break ? '\n' : '')).join('');

describe('edits', () => {
  it('says nothing of what was undone', () => {
    const draft = draftOf(nested, 'z', 3);
    const log = new EditLog(draft.document);
    const typed = insertText(draft, 'x');
    expect(log.take(draft.document)).toEqual([]);
    expect(log.take(typed.document)).toEqual([
      { type: 'text', id: 'z', base: [{ text: 'End' }], inlines: [{ text: 'Endx' }] },
    ]);
    expect(log.take(typed.document)).toEqual([]);
  });

  it('brings a deleted block back under another id', () => {
    const draft = draftOf(nested, 'z', 0);
    const log = new EditLog(draft.document);
    log.take(remove(select(draft, ['q', 0], ['z', 3]), -1, 'character').document);
    const back = log.take(draft.document);
    const inserted = back.filter((edit) => edit.type === 'insert');
    expect(inserted).toHaveLength(2);
    expect(inserted.every(({ id }) => id.startsWith('new-'))).toBe(true);
    expect(inserted[1]).toMatchObject({ after: inserted[0]!.id });
  });

  it('leads the source to the same text, whatever is done', () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * below);
    };
    for (let round = 0; round < 60; round++) {
      let draft = draftOf(nested, 'z', 0);
      const log = new EditLog(draft.document);
      const source = new Source(draft.document);
      const past = [draft];
      for (let i = 0; i < 40; i++) {
        const texts = draft.document.blocks.filter((block) => block.kind !== 'solid');
        const place = () => {
          const block = texts[random(texts.length)]!;
          const offset = block.text.clear(random(block.text.length + 1), -1);
          return { block: block.id, offset };
        };
        const at = place();
        draft = { ...draft, selection: { anchor: at, focus: random(3) ? at : place() } };
        const kinds = ['heading2', 'todo', 'number', 'quote', 'paragraph'] as const;
        const operations: (() => Draft)[] = [
          () => insertText(draft, 'word '),
          () => splitBlock(draft),
          () => breakLine(draft),
          () => remove(draft, -1, 'character'),
          () => remove(draft, 1, 'word'),
          () => toggleKind(draft, kinds[random(kinds.length)]!),
          () => toggleStyle(draft, 'bold'),
          () => toggleTodo(draft, texts[random(texts.length)]!.id),
          () => insertPieces(draft, piecesFromText('one\n- two\n# three')),
          () => past[random(past.length)]!,
        ];
        draft = operations[random(operations.length)]!();
        past.push(draft);
        const { focus } = draft.selection;
        const stands = draft.document.blocks.find(({ id }) => id === focus.block)!;
        expect(stands.kind !== 'solid' && focus.offset <= stands.text.length).toBe(true);
        expect(documentOf(bookOf(draft.document)).blocks.map(({ id }) => id)).toEqual(
          draft.document.blocks.map(({ id }) => id),
        );
        if (random(4) === 0) for (const edit of log.take(draft.document)) source.apply(edit);
      }
      for (const edit of log.take(draft.document)) source.apply(edit);
      expect(source.outline()).toEqual(new Source(draft.document).outline());
      for (const block of draft.document.blocks)
        if (block.kind !== 'solid') expect(block.text.text).not.toMatch(/\n\n/);
    }
  });
});
