import type { Block, Book, LaidOutBook } from '@turner/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTypesetter, measureImages, type StyleOverrides } from '../src/index.ts';
import { loadBundledFont } from '../src/node.ts';
import { readingStyle } from '../src/reading.ts';
import { BookTypesetter } from '../src/typesetter.ts';
import { manyNotes, notes } from './notes.ts';

const lay = async (book: Book, style: StyleOverrides = {}): Promise<LaidOutBook> =>
  (await createTypesetter({ loadFont: loadBundledFont, book, style })).layout(book);
const createEditable = (book: Book): Promise<BookTypesetter> =>
  BookTypesetter.create({ loadFont: loadBundledFont, book });
const short = (count: number): Book => ({
  meta: { title: 'Minutes', author: '', language: 'en' },
  sections: Array.from({ length: count }, (_, i) => ({
    id: `s${i}`,
    kind: 'chapter',
    title: `Part ${i + 1}`,
    blocks: [{ type: 'paragraph', inlines: [{ text: 'Nothing was decided.' }] }],
  })),
});
const blocks = (...content: Block[]): Book => ({
  meta: { title: 'Notes', author: '', language: 'en' },
  sections: [{ id: 's', kind: 'chapter', title: 'Notes', blocks: content }],
});

describe('page breaks', () => {
  let laidOut: LaidOutBook;
  beforeAll(async () => {
    laidOut = await lay(manyNotes);
  });
  const isText = (kind: string): boolean => kind === 'body' || kind === 'chapter-opening';

  it('keeps headings and lead-ins with what follows, and captions with their figures', () => {
    const headings = ['WHAT WE KNOW', 'BEFORE THE REGATTA', 'COSTS SO FAR'];
    let seen = 0;
    for (const page of laidOut.pages.filter((p) => isText(p.kind))) {
      const runs = page.items.filter((i) => i.type === 'glyphs' && i.y < 530);
      const texts = runs.map((r) => (r.type === 'glyphs' ? r.text.trim() : ''));
      const at = texts.map((t) => headings.includes(t.toUpperCase()));
      seen += at.filter(Boolean).length;
      expect(at.at(-1)).toBe(false);
      for (const r of runs) {
        if (r.type !== 'glyphs' || !/^(Prices as quoted|The harbour office at low)/.test(r.text)) {
          continue;
        }
        // Lower than the first line of a page.
        expect(r.y).toBeGreaterThan(90);
      }
    }
    expect(seen).toBeGreaterThan(8);
  });

  it('keeps a small table on one page', () => {
    for (const { items } of laidOut.pages) {
      const text = items.map((i) => (i.type === 'glyphs' ? i.text : '')).join('');
      expect(text.includes('Lunar wheel, 57')).toBe(text.includes('Prices as quoted'));
    }
  });

  it('never cuts a picture', () => {
    const pictures = laidOut.pages.flatMap((p) => p.items.filter((i) => i.type === 'image'));
    expect(pictures.length).toBeGreaterThan(4);
    for (const i of pictures) if (i.type === 'image') expect(i.y + i.height).toBeLessThan(530);
  });

  it('leaves no page nearly empty in the middle of a section', () => {
    laidOut.pages.forEach((page, i) => {
      if (page.kind !== 'body' || laidOut.pages[i + 1]?.sectionId !== page.sectionId) return;
      const lowest = Math.max(
        ...page.items.map((x) => ('height' in x ? x.y + x.height : x.y)).filter((y) => y < 530),
      );
      expect(lowest).toBeGreaterThan(330);
    });
  });
});

it('keeps the targets of links, over each line they touch', async () => {
  const laidOut = await lay(notes);
  const links = laidOut.pages.flatMap((p) => p.items.filter((i) => i.type === 'link'));
  const targets = new Set(links.map((l) => (l.type === 'link' ? l.href : '')));
  expect(targets.size).toBe(2);
  expect(links.length).toBeGreaterThan(3);
  for (const l of links) if (l.type === 'link') expect(l.width).toBeGreaterThan(4);
});

it('reports characters its typefaces lack, and gives them room', async () => {
  const { missing, pages } = await lay(notes);
  expect(missing).toEqual(expect.arrayContaining(['🎉', '山', '潮', '⚠️']));
  expect(missing).not.toContain('М');
  expect(missing!.every((c) => c.trim())).toBe(true);
  const items = pages.flatMap((p) => p.items.filter((i) => i.type === 'system-text'));
  for (const i of items) if (i.type === 'system-text') expect(i.width).toBeGreaterThan(5);
  expect((await lay(short(1))).missing).toBeUndefined();
});

it('divides Chinese and Japanese between characters, not before closing marks', async () => {
  const laidOut = await lay(
    blocks({
      type: 'paragraph',
      inlines: [{ text: '潮の満ち引きを示す時計は、港の事務所に掛けられている。'.repeat(12) }],
    }),
  );
  const rows = new Map<string, string>();
  for (const page of laidOut.pages) {
    for (const i of page.items) {
      if (i.type !== 'system-text' || page.kind === 'title') continue;
      const key = `${page.index}:${i.y}`;
      rows.set(key, (rows.get(key) ?? '') + i.text);
    }
  }
  const texts = [...rows.values()];
  expect(texts.length).toBeGreaterThan(10);
  for (const t of texts) expect(t).not.toMatch(/^[、。]/);
});

describe('binding', () => {
  const kinds = (book: LaidOutBook): string[] => book.pages.map((p) => p.kind);

  it('makes a booklet of a page of notes', async () => {
    const laidOut = await lay(short(1));
    expect(kinds(laidOut).slice(0, 3)).toEqual(['title', 'copyright', 'chapter-opening']);
    expect(
      kinds(laidOut)
        .slice(3)
        .every((k) => k === 'blank'),
    ).toBe(true);
    expect(laidOut.pages).toHaveLength(12);
    const words = laidOut.pages[1]!.items.map((i) => ('text' in i ? i.text : '')).join('');
    expect(words).not.toMatch(/public domain/);
  });

  it('lists the contents from three sections on, unless told otherwise', async () => {
    expect(kinds(await lay(short(2)))).not.toContain('contents');
    expect(kinds(await lay(short(3)))).toContain('contents');
    expect(kinds(await lay(short(2), { contents: true }))).toContain('contents');
    expect(kinds(await lay(short(3), { contents: false }))).not.toContain('contents');
    const full = kinds(await lay(short(1), { frontMatter: 'full', minLeaves: 0 }));
    expect(full).toContain('half-title');
    expect(full).toContain('colophon');
  });
});

it('keeps the title of a callout with its text, wherever the page ends', async () => {
  const typesetter = await createTypesetter({ loadFont: loadBundledFont });
  const paragraph = (text: string, bold = false): Block => ({
    type: 'paragraph',
    inlines: [{ text, ...(bold && { styles: ['bold'] }) }],
  });
  const callout: Block = {
    type: 'callout',
    blocks: [paragraph('Warning', true), paragraph('Mind the step.')],
  };
  for (let lines = 12; lines < 32; lines++) {
    const before = Array.from({ length: lines }, () => paragraph('So.'));
    const { pages } = typesetter.layout(blocks(...before, callout));
    const pageOf = (word: string) =>
      pages.findIndex(({ items }) => items.some((i) => 'text' in i && i.text.includes(word)));
    expect(pageOf('Warning'), `after ${lines} lines`).toBe(pageOf('Mind'));
  }
});

it('does not list text that comes before the first heading, but calls it by the title', async () => {
  const { title: _, ...opening } = short(1).sections[0]!;
  const book = { ...short(4), sections: [opening, ...short(4).sections.slice(1)] };
  const laidOut = await lay(book);
  const contents = laidOut.pages.find((page) => page.kind === 'contents')!;
  const listed = contents.items.map((i) => ('text' in i ? i.text : '')).join('');
  expect(listed.replace(/\s/g, '').toLowerCase()).toBe('contentspart22part33part44');
  expect(laidOut.toc.map(({ label }) => label)).toEqual(['Minutes', 'Part 2', 'Part 3', 'Part 4']);
});

describe('a note without headings', () => {
  const plain = (title: string, words = 400): Book => ({
    meta: { title, author: '', language: 'en' },
    sections: [
      {
        id: 's',
        kind: 'chapter',
        blocks: [{ type: 'paragraph', inlines: [{ text: 'Flour '.repeat(words) }] }],
      },
    ],
  });
  const wordsOf = ({ items }: LaidOutBook['pages'][number]): string =>
    items
      .map((i) => ('text' in i ? i.text : ''))
      .join('')
      .replace(/\s/g, '')
      .toLowerCase();
  const pageOne = ({ pages }: LaidOutBook) => pages.findIndex(({ folio }) => folio === '1');

  it.each(['garamond', 'caveat'] as const)(
    'has its title over the first page and the others: "%s"',
    async (typeface) => {
      const { pages, ...rest } = await lay(plain('Quince Paste'), readingStyle({ typeface }));
      const first = pageOne({ pages, ...rest });
      expect(wordsOf(pages[0]!)).toContain('quincepaste');
      expect(wordsOf(pages[first]!)).toMatch(/^quincepasteflour/);
      expect(wordsOf(pages[first + 1]!)).toContain('quincepaste');
    },
  );

  it('has none if the note has none', async () => {
    const laidOut = await lay(plain(' '));
    expect(wordsOf(laidOut.pages[pageOne(laidOut)]!)).toMatch(/^flour/);
  });

  it('leaves the text where it is under a title of one line, and lists nothing', async () => {
    const [none, one] = [await lay(plain('', 30)), await lay(plain('Pie', 30))];
    const bottom = ({ pages }: LaidOutBook) =>
      Math.max(...pages[pageOne({ pages } as LaidOutBook)]!.items.map((i) => ('y' in i ? i.y : 0)));
    expect(bottom(one)).toBe(bottom(none));
    expect(one.pages.some(({ kind }) => kind === 'contents')).toBe(false);
  });

  it('follows a change of the title while somebody writes', async () => {
    const typesetter = await createEditable(plain('Pie'));
    const live = typesetter.edit(plain('Pie'));
    const { layout } = live.update(plain('Tart'), { writing: 'title' });
    const first = pageOne(layout);
    for (const page of [0, first, first + 1]) {
      expect(wordsOf(layout.pages[page]!)).toContain('tart');
      expect(wordsOf(layout.pages[page]!)).not.toContain('pie');
    }
  });
});

it('puts the description in place of a picture that cannot be loaded', async () => {
  const book = blocks({ type: 'image', src: 'gone', alt: 'A tide table' });
  const measured = await measureImages(book, () => Promise.reject(new Error('gone')));
  expect(JSON.stringify(measured.sections[0]!.blocks)).toContain('A tide table');
  expect(measured.sections[0]!.blocks[0]!.type).toBe('quote');
});
