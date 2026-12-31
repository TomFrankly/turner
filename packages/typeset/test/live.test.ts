import type { Block, Book, Inline } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { caretAt } from '../src/carets.ts';
import type { LiveLayout } from '../src/live.ts';
import { loadBundledFont } from '../src/node.ts';
import { readingStyle } from '../src/reading.ts';
import { BookTypesetter } from '../src/typesetter.ts';
import { edited, identified, longNote, textOf, texts } from './editing.ts';
import { notes } from './notes.ts';

async function edit(book: Book): Promise<{ typesetter: BookTypesetter; live: LiveLayout }> {
  const style = readingStyle({});
  const typesetter = await BookTypesetter.create({ loadFont: loadBundledFont, book, style });
  return { typesetter, live: typesetter.edit(book) };
}

const insert =
  (at: number, text: string) =>
  (inlines: Inline[]): Inline[] => {
    let from = 0;
    return inlines.map((inline, i) => {
      const n = at - from;
      from += inline.text.length;
      const here = n >= 0 && (at < from || i === inlines.length - 1);
      const done = n < 0;
      if (done || !here) return inline;
      return { ...inline, text: inline.text.slice(0, n) + text + inline.text.slice(n) };
    });
  };

/** Text of a page as drawn, for comparison without places. */
const linesWith = (live: LiveLayout, block: string) =>
  live.carets.flatMap(({ lines }, page) =>
    lines.filter((line) => line.block === block).map((line) => ({ page, ...line })),
  );

describe('a layout that is edited', () => {
  it('returns to what a new layout would be once nobody is writing', async () => {
    let book = identified(notes);
    const { typesetter, live } = await edit(book);
    for (const id of [...texts(book).keys()].slice(0, 12)) {
      book = edited(book, id, insert(4, ' and some more words, so that lines move'));
      live.update(book, { writing: id });
    }
    live.update(book);
    expect(live.layout).toEqual(typesetter.layout(book));
  });

  it('looks as it does to readers, with the empty lines of what can be written in', async () => {
    const paragraph = (id: string, inlines: Inline[]): Block => ({
      type: 'paragraph',
      id,
      editable: true,
      inlines,
    });
    const book: Book = {
      ...longNote(2),
      sections: [
        {
          id: 's',
          kind: 'chapter',
          blocks: [
            paragraph('a', [{ text: 'Flour' }]),
            paragraph('b', []),
            paragraph('c', [{ text: 'Water', break: true }, { text: '' }]),
            { type: 'heading', id: 'd', level: 2, editable: true, inlines: [] },
            paragraph('e', [{ text: 'Salt' }]),
          ],
        },
      ],
    };
    const { typesetter, live } = await edit(book);
    expect(caretAt(live.carets, { block: 'b', offset: 0 })).not.toBeNull();
    expect(typesetter.layout(book)).toEqual(live.layout);
  });

  it('has the places for the caret that a new layout would have, wherever lines have moved to', async () => {
    let book = identified(notes);
    const { typesetter, live } = await edit(book);
    const ids = [...texts(book).keys()];
    for (const at of [3, 0, 8, 1, 5]) {
      book = edited(
        book,
        ids[at]!,
        insert(2, ' a line or two more of it, to push the others down'),
      );
      live.update(book, { writing: ids[at]! });
    }
    live.update(book);
    const afresh = typesetter.edit(book);
    expect(live.carets).toEqual(afresh.carets);
    expect(live.layout).toEqual(afresh.layout);
  });

  it('knows apart paragraphs that read the same', async () => {
    const book = longNote(60);
    const [section] = book.sections as [(typeof book.sections)[0]];
    const alike = (ids: string[]): Book => ({
      ...book,
      sections: [
        {
          ...section,
          blocks: ids.map((id) => ({ type: 'paragraph', id, inlines: [{ text: 'The same.' }] })),
        },
      ],
    });
    const { live } = await edit(alike(['a', 'b', 'c']));
    live.update(alike(['a', 'c', 'd']));
    expect(live.carets.flatMap(({ lines }) => lines.map((line) => line.block))).toEqual([
      'a',
      'c',
      'd',
    ]);
  });

  it('says which pages have changed, and hands back the others as they were', async () => {
    const book = longNote(2000);
    const { live } = await edit(book);
    const before = live.layout.pages;
    expect(live.update(book).changedPages).toEqual([]);
    expect(live.update(book, { writing: 'b9' }).changedPages).toEqual([]);
    const { layout, changedPages } = live.update(edited(book, 'b9', insert(30, 'x')), {
      writing: 'b9',
    });
    const page = caretAt(live.carets, { block: 'b9', offset: 31 })!.page;
    expect(changedPages).toContain(page);
    expect(changedPages.length).toBeLessThan(3);
    layout.pages.forEach((now, i) => {
      if (!changedPages.includes(i)) expect(now).toBe(before[i]);
    });
  });

  it('leaves the lines above the caret alone while one types at the end of a paragraph', async () => {
    let book = longNote(700);
    const { live } = await edit(book);
    const words = 'and so the harbour kept its own time, a little ahead of everybody else, '.repeat(
      26,
    );
    let before = linesWith(live, 'b4');
    let start = book;
    for (const letter of words.match(/.{1,9}/g)!) {
      const end = texts(start).get('b4')!.length;
      start = book = edited(start, 'b4', insert(end, letter));
      live.update(book, { writing: 'b4' });
      const now = linesWith(live, 'b4');
      expect(now.length).toBeGreaterThanOrEqual(before.length);
      // A word that outgrows the last line leaves it; the lines above are as they were.
      const settled = before.slice(0, -1);
      expect(now.slice(0, settled.length).map(({ page, offsets }) => [page, offsets[0]])).toEqual(
        settled.map(({ page, offsets }) => [page, offsets[0]]),
      );
      before = now;
    }
    expect(new Set(before.map(({ page }) => page)).size).toBeGreaterThan(1);
  });

  it('moves nothing when a letter is typed and deleted again', async () => {
    const book = longNote(1500, 5);
    const { live } = await edit(book);
    live.update(edited(book, 'b6', insert(100, ' ')), { writing: 'b6' });
    live.update(book, { writing: 'b6' });
    const first = live.layout.pages.map(({ items }) => items);
    live.update(edited(book, 'b6', insert(100, 'm')), { writing: 'b6' });
    live.update(book, { writing: 'b6' });
    expect(live.layout.pages.map(({ items }) => items)).toEqual(first);
  });

  it('makes room for a paragraph that is divided, and closes up when it is joined again', async () => {
    const book = longNote(900);
    const { live } = await edit(book);
    const [section] = book.sections;
    const split = section!.blocks.flatMap((block): Block[] => {
      if (block.id !== 'b3' || block.type !== 'paragraph') return [block];
      const text = textOf(block.inlines);
      return [
        { ...block, inlines: [{ text: text.slice(0, 50) }] },
        { type: 'paragraph', id: 'new', inlines: [] },
        { type: 'paragraph', id: 'rest', inlines: [{ text: text.slice(50) }] },
      ];
    });
    const divided = { ...book, sections: [{ ...section!, blocks: split }] };
    live.update(divided, { writing: 'new' });
    const caret = caretAt(live.carets, { block: 'new', offset: 0 });
    const next = caretAt(live.carets, { block: 'rest', offset: 0 });
    expect(caret && next && (next.page > caret.page || next.top > caret.top)).toBe(true);
    live.update(book, { writing: 'b3' });
    expect(caretAt(live.carets, { block: 'new', offset: 0 })).toBeNull();
    for (const [block, text] of texts(book))
      expect(linesWith(live, block).at(-1)!.offsets.at(-1)).toBe(text.length);
  });

  it('keeps every line on the page and in order through many edits', async () => {
    let book = identified(notes);
    const { live, typesetter } = await edit(book);
    const { firstBaseline, leading, lines } = typesetter.metrics;
    let state = 7;
    const next = (n: number): number => (state = (state * 48271) % 2147483647) % n;
    for (let n = 0; n < 150; n++) {
      const all = [...texts(book)];
      const [id, text] = all[next(all.length)]!;
      const at = next(text.length + 1);
      const cut = next(3) === 0;
      book = edited(book, id, (inlines) =>
        cut && inlines.length === 1
          ? [{ ...inlines[0]!, text: text.slice(0, at) }]
          : insert(at, next(4) ? ' harbour' : ' of the lunar train of wheels'.repeat(6))(inlines),
      );
      live.update(book, { writing: id });
      for (const page of live.carets) {
        let last = 0;
        for (const { baseline } of page.lines) {
          expect(baseline).toBeGreaterThan(last);
          expect(baseline).toBeLessThan(firstBaseline + (lines + 1.5) * leading);
          last = baseline;
        }
      }
      for (const [block, content] of texts(book)) {
        if (linesWith(live, block).at(-1)?.offsets.at(-1) !== content.length)
          expect.fail(`${block} lost its end`);
      }
    }
  });
});
