import type { Block, Book } from '@turner/core';
import { describe, expect, it } from 'vitest';
import {
  caretAt,
  moveCaret,
  positionAt,
  rangeRects,
  type PageCarets,
  type TextPosition,
} from '../src/carets.ts';
import { readingStyle } from '../src/reading.ts';
import { loadBundledFont } from '../src/node.ts';
import { BookTypesetter } from '../src/typesetter.ts';
import { identified, texts } from './editing.ts';
import { fixture } from './fixture.ts';
import { notes } from './notes.ts';

const note = (...blocks: Block[]): Book => ({
  meta: { title: 'Note', author: '', language: 'en' },
  sections: [{ id: 'n', kind: 'chapter', title: 'Note', blocks }],
});
const p = (id: string, text: string): Block => ({ type: 'paragraph', id, inlines: [{ text }] });

async function edit(book: Book, choices = {}) {
  const typesetter = await BookTypesetter.create({
    loadFont: loadBundledFont,
    book,
    style: { ...readingStyle(choices) },
  });
  return { typesetter, live: typesetter.edit(book) };
}

const linesOf = (pages: readonly PageCarets[], block: string) =>
  pages.flatMap((page) => page.lines.filter((line) => line.block === block));

const graphemes = (text: string): number[] => [
  ...Array.from(new Intl.Segmenter().segment(text), ({ index }) => index),
  text.length,
];

describe.each([
  ['notes', identified(notes)],
  ['a specimen of every construct', identified(fixture)],
])('%s', (_, book) => {
  it('is set for editing as it is for reading', async () => {
    const { typesetter, live } = await edit(book);
    expect(live.layout).toEqual(typesetter.layout(book));
    expect(live.carets).toHaveLength(live.layout.pages.length);
  });

  it('has a stop on either side of every character', async () => {
    const { live } = await edit(book, { size: 3 });
    const equation = [...texts(book)].find(([, text]) => text.includes('a wheel of 2m'))?.[0];
    for (const [block, text] of texts(book)) {
      const stops = new Set(linesOf(live.carets, block).flatMap((line) => line.offsets));
      const missing = graphemes(text).filter((at) => !stops.has(at));
      // An equation in the text is one thing.
      if (block === equation) expect(missing).toEqual([text.indexOf('2m') + 1]);
      else expect(missing, `${block}: ${text}`).toEqual([]);
    }
  });

  it('finds the way back from every place to its position', async () => {
    const { live } = await edit(book);
    for (const { lines } of live.carets) {
      for (const { block, offsets, xs } of lines) {
        offsets.forEach((offset, i) => {
          if (xs[i] === xs[i - 1] || xs[i] === xs[i + 1]) return;
          const end = i === offsets.length - 1;
          for (const affinity of end ? (['before', 'after'] as const) : (['after'] as const)) {
            const at = caretAt(live.carets, { block, offset, affinity })!;
            const back = positionAt(live.carets, at.page, at.x, at.top + at.height / 2)!;
            expect([back.block, back.offset]).toEqual([block, offset]);
          }
        });
      }
    }
  });

  it('stays with the ink', async () => {
    const { live } = await edit(book);
    live.layout.pages.forEach((page, i) => {
      for (const { baseline, xs, top, height } of live.carets[i]!.lines) {
        expect(top).toBeLessThan(baseline);
        expect(top + height).toBeGreaterThan(baseline);
        const ink = page.items.flatMap((item) =>
          item.type === 'glyphs' && Math.abs(item.y - baseline) < 0.02 && item.font !== 'display'
            ? item.xs
            : [],
        );
        if (ink.length === 0) continue;
        expect(Math.max(...xs)).toBeGreaterThan(Math.max(...ink) - 0.02);
      }
    });
  });

  it('steps through every line down the pages and up again', async () => {
    const { live } = await edit(book);
    const count = live.carets.flatMap(({ lines }) => lines).length;
    const first = live.carets.flatMap(({ lines }) => lines)[0]!;
    let at: TextPosition = { block: first.block, offset: first.offsets[0]! };
    let goal: number | undefined;
    for (const move of ['down', 'up'] as const) {
      let steps = 1;
      for (let next = moveCaret(live.carets, at, move, goal); next; steps++) {
        ({ position: at, goalX: goal } = next);
        next = moveCaret(live.carets, at, move, goal);
      }
      expect(steps).toBe(count);
    }
  });
});

describe('a caret', () => {
  it('stands inside a ligature and beside an accent of its own', async () => {
    const { live } = await edit(note(p('a', 'office e\u0301clair')), { typeface: 'garamond' });
    const [line] = linesOf(live.carets, 'a');
    expect(line!.offsets).toEqual(graphemes('office e\u0301clair'));
    line!.xs.slice(1).forEach((x, i) => expect(x).toBeGreaterThan(line!.xs[i]!));
  });

  it('has a line in an empty paragraph, and moves with spaces and forced breaks at the end', async () => {
    const { live } = await edit(
      note(
        p('a', ''),
        p('b', 'one  '),
        { type: 'paragraph', id: 'c', inlines: [{ text: 'two', break: true }] },
        p('d', '  '),
      ),
    );
    expect(caretAt(live.carets, { block: 'a', offset: 0 })).not.toBeNull();
    const xs = [3, 4, 5].map((offset) => caretAt(live.carets, { block: 'b', offset })!.x);
    expect(xs[1]).toBeGreaterThan(xs[0]!);
    expect(xs[2]).toBeGreaterThan(xs[1]!);
    const end = caretAt(live.carets, { block: 'c', offset: 4 })!;
    expect(end.top).toBeGreaterThan(caretAt(live.carets, { block: 'c', offset: 3 })!.top);
    expect(caretAt(live.carets, { block: 'd', offset: 2 })!.x).toBeGreaterThan(
      caretAt(live.carets, { block: 'd', offset: 0 })!.x,
    );
  });

  it('tells the end of a divided word from its continuation', async () => {
    const { live } = await edit(identified(notes));
    const pages = live.carets;
    const lines = pages.flatMap((page) => page.lines);
    const i = lines.findIndex(
      (line, n) =>
        line.block === lines[n + 1]?.block && line.offsets.at(-1) === lines[n + 1]!.offsets[0],
    );
    expect(i).toBeGreaterThan(-1);
    const { block, offsets } = lines[i]!;
    const at = { block, offset: offsets.at(-1)! };
    const before = caretAt(pages, { ...at, affinity: 'before' })!;
    const after = caretAt(pages, at)!;
    expect(after.top !== before.top || after.page !== before.page).toBe(true);
    expect(moveCaret(pages, { ...at, affinity: 'before' }, 'lineEnd')!.position).toEqual({
      ...at,
      affinity: 'before',
    });
  });

  it('steps over an equation in the text', async () => {
    const inlines = [{ text: 'so ' }, { text: 'x + y', equation: 'x+y' }, { text: ' holds' }];
    const { live } = await edit(note({ type: 'paragraph', id: 'a', inlines }));
    const { offsets } = linesOf(live.carets, 'a')[0]!;
    expect(offsets).toEqual([0, 1, 2, 3, 8, 9, 10, 11, 12, 13, 14]);
  });

  it('goes from right to left in text that does, and words follow in that order', async () => {
    const hebrew = 'שלום עולם, abc def סוף';
    const { live } = await edit(note(p('a', hebrew)), { align: 'ragged' });
    const [line] = linesOf(live.carets, 'a');
    const { offsets, xs, ends } = line!;
    expect(ends).toHaveLength(offsets.length - 1);
    const x = (at: number): number => xs[offsets.indexOf(at)]!;
    expect(x(0)).toBeGreaterThan(x(1));
    expect(x(3)).toBeGreaterThan(x(5));
    expect(x(11)).toBeLessThan(x(12));
    expect(x(11)).toBeLessThan(x(15));
    expect(x(19)).toBeLessThan(x(11));
    const [rect, ...more] = rangeRects(
      live.carets,
      { block: 'a', offset: 0 },
      { block: 'a', offset: 4 },
    );
    expect(more).toEqual([]);
    expect(rect!.x + rect!.width).toBeCloseTo(x(0), 0);
  });
});

describe('a selection', () => {
  it('covers whole lines between its ends, whichever way it was made', async () => {
    const book = identified(notes);
    const { live } = await edit(book);
    const lines = live.carets.flatMap((page) => page.lines);
    const a = { block: lines[1]!.block, offset: lines[1]!.offsets[4]! };
    const b = { block: lines[5]!.block, offset: lines[5]!.offsets[3]! };
    const rects = rangeRects(live.carets, a, b);
    expect(rects).toEqual(rangeRects(live.carets, b, a));
    expect(rects).toHaveLength(5);
    expect(rects[0]!.x).toBe(lines[1]!.xs[4]);
    expect(rects[1]!.x).toBe(lines[2]!.xs[0]);
    expect(rects[4]!.x + rects[4]!.width).toBeCloseTo(lines[5]!.xs[3]!);
    expect(rangeRects(live.carets, a, a)).toEqual([]);
  });

  it('gives a to-do its box to tick', async () => {
    const { live } = await edit(identified(notes));
    const boxes = live.carets.flatMap((page) => page.boxes);
    const todos = boxes.filter(({ kind }) => kind === 'todo');
    expect(todos.length).toBeGreaterThan(0);
    for (const { width, height } of todos) expect(Math.min(width, height)).toBeGreaterThan(5);
    expect(boxes.some(({ kind }) => kind === 'solid')).toBe(true);
  });
});

describe('in the parts of a book that readers can write in', () => {
  const cell = (text: string) => (text ? [{ text }] : []);
  const row = (...cells: string[]) => cells.map(cell);
  const words = 'one two three four five six seven eight nine ten eleven twelve';

  it('gives every cell of a table its own places, row by row', async () => {
    const rows = [row('Tool', 'Use', ''), row('Rake', words, words), row('Hoe', 'Weeds', 'June')];
    const { live } = await edit({
      ...note(p('a', 'Before'), { type: 'table', id: 't', rows, rowSources: [], headerRow: true }),
    });
    expect(live.carets.flatMap(({ lines }) => lines.filter((line) => line.cell))).toEqual([]);
    const rowSources = ['r0', 'r1', 'r2'].map((id) => ({ id, editable: true as const }));
    const table: Block = { type: 'table', id: 't', rows, rowSources, headerRow: true };
    const { live: written } = await edit(note(p('a', 'Before'), table, p('z', 'After')));
    const { carets } = written;
    const cells = carets.flatMap(({ lines }) => lines.flatMap((l) => (l.cell ? [l.block] : [])));
    expect([...new Set(cells)]).toEqual(
      ['r0', 'r1', 'r2'].flatMap((id) => [`${id}/0`, `${id}/1`, `${id}/2`]),
    );
    expect(cells.filter((id) => id === 'r1/1').length).toBeGreaterThan(1);
    expect(linesOf(carets, 'r0/2')[0]!.offsets).toEqual([0]);

    const down = (block: string, offset: number) =>
      moveCaret(carets, { block, offset }, 'down')!.position.block;
    expect(down('r0/1', 0)).toBe('r1/1');
    expect(down('r1/1', 0)).toBe('r1/1');
    expect(down('r1/1', words.length)).toBe('r2/1');
    expect(down('r2/1', 0)).toBe('z');
    expect(moveCaret(carets, { block: 'r2/2', offset: 4 }, 'up')!.position.block).toBe('r1/2');

    // Below the end of a short cell is still that cell.
    const [short] = linesOf(carets, 'r1/0');
    const deep = linesOf(carets, 'r1/1').at(-1)!;
    const page = carets.findIndex(({ lines }) => lines.includes(short!));
    expect(positionAt(carets, page, short!.xs[1]!, deep.baseline)!.block).toBe('r1/0');
  });

  it('keeps the parts of a cell on two pages together', async () => {
    const long = Array.from({ length: 60 }, () => words).join(' ');
    const { live } = await edit(
      note({
        type: 'table',
        id: 't',
        rows: [row(long, 'short', long)],
        rowSources: [{ id: 'r', editable: true }],
      }),
    );
    const { carets } = live;
    const at = caretAt(carets, { block: 'r/0', offset: long.length })!;
    expect(at.page).toBeGreaterThan(caretAt(carets, { block: 'r/0', offset: 0 })!.page);
    const rects = rangeRects(
      carets,
      { block: 'r/0', offset: 0 },
      { block: 'r/0', offset: long.length },
    );
    const { right } = linesOf(carets, 'r/0')[0]!.cell!;
    const [first] = carets.filter(({ lines }) => lines.length);
    for (const { page, x } of rects)
      expect(x - carets[page]!.left).toBeLessThan(right - first!.left);
  });

  it('has a line for a caption without words only while the caret is in it', async () => {
    const image: Block = { type: 'image', id: 'i', src: 'a.png', captionEditable: true };
    const { live } = await edit(note(p('a', 'Before'), image, p('z', 'After')));
    expect(linesOf(live.carets, 'i/caption')).toHaveLength(0);
    live.update(note(p('a', 'Before'), image, p('z', 'After')), { writing: 'i/caption' });
    expect(linesOf(live.carets, 'i/caption')).toMatchObject([{ offsets: [0] }]);
  });

  it('knows the letters of a title, whatever is shown for them', async () => {
    const title = ' Die  Straße der vielen kleinen Häuser am Hafen ';
    for (const typeface of ['garamond', 'caveat']) {
      const book = { ...note(p('a', 'Text')), writing: { title: [{ text: title }] } };
      const { live } = await edit({ ...book, meta: { ...book.meta, title } }, { typeface });
      const lines = linesOf(live.carets, 'title');
      expect(lines.length).toBeGreaterThan(0);
      const stops = lines.flatMap(({ offsets }) => offsets);
      for (const word of ['Straße', 'der', 'Hafen']) expect(stops).toContain(title.indexOf(word));
      expect(stops.at(-1)).toBe(title.length);
      expect([...stops].sort((a, b) => a - b)).toEqual(stops);
      for (const { offsets, xs } of lines) expect(xs).toHaveLength(offsets.length);
    }
  });

  describe('the title over a text without a name', () => {
    const titled = (title: string, section = {}): Book => {
      const book = note(p('a', 'Text'));
      const [first] = book.sections;
      const { title: _, label: __, ...unnamed } = first!;
      return {
        meta: { ...book.meta, title: title.trim() },
        sections: [{ ...unnamed, ...section }],
        writing: { title: [{ text: title }] },
      };
    };
    const over = (live: { carets: readonly PageCarets[] }) => {
      const page = live.carets.findIndex(({ lines }) => lines.some(({ block }) => block === 'a'));
      return { page, lines: live.carets[page]!.lines.filter(({ block }) => block === 'title') };
    };

    it.each(['garamond', 'caveat'])('has a place for every letter: %s', async (typeface) => {
      const title = ' Die  Straße der vielen kleinen Häuser am großen alten Hafen ';
      const { live } = await edit(titled(title), { typeface });
      const { page, lines } = over(live);
      expect(lines.length).toBeGreaterThan(1);
      const stops = lines.flatMap(({ offsets }) => offsets);
      for (const word of ['Die', 'Straße', 'der', 'Hafen'])
        expect(stops).toContain(title.indexOf(word));
      expect(stops.at(-1)).toBe(title.length);
      // On the letters themselves.
      const { items } = live.layout.pages[page]!;
      for (const { baseline } of lines)
        expect(items.some((item) => 'y' in item && Math.abs(item.y - baseline) < 0.02)).toBe(true);
      const text = live.carets[page]!.lines.find(({ block }) => block === 'a')!;
      expect(lines.at(-1)!.top).toBeLessThan(text.top);
    });

    it('has one for a title without words, and keeps up with it', async () => {
      const { live } = await edit(titled(''));
      expect(over(live).lines).toMatchObject([{ offsets: [0] }]);
      live.update(titled('Pie'), { writing: 'title' });
      expect(over(live).lines).toMatchObject([{ offsets: [0, 1, 2, 3] }]);
    });

    it('is not that of the section', async () => {
      for (const own of [{ title: 'Crust' }, { label: 'I' }]) {
        const { live } = await edit(titled('Pie', own));
        expect(over(live).lines).toEqual([]);
        expect(linesOf(live.carets, 'title')).toHaveLength(1);
      }
    });
  });
});
