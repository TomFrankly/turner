import type { Book, DisplayItem } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { loadFaces } from '../src/fonts.ts';
import { loadBundledFont } from '../src/node.ts';
import { FontFileError, readPersonalFont, withPersonalFonts } from '../src/personal.ts';
import type { TypesetBook } from '../src/paper.ts';
import { readingStyle, typefaces, type ReadingChoices } from '../src/reading.ts';
import { BookTypesetter } from '../src/typesetter.ts';
import { edited, identified, texts } from './editing.ts';
import { notes } from './notes.ts';

const hands = typefaces.filter(({ hand }) => hand).map(({ id }) => id);

async function write(choices: ReadingChoices, book: Book = notes) {
  const style = readingStyle(choices);
  const typesetter = await BookTypesetter.create({ loadFont: loadBundledFont, book, style });
  return { typesetter, layout: typesetter.layout(book) as TypesetBook };
}

const note = (...inlines: { text: string; styles?: ('bold' | 'italic')[] }[]): Book => ({
  meta: { title: 'N', author: '', language: 'en' },
  sections: [{ id: 'n', kind: 'chapter', blocks: [{ type: 'paragraph', inlines }] }],
});
const bodyOf = ({ pages }: TypesetBook): DisplayItem[] =>
  pages.filter(({ kind }) => kind === 'body' || kind === 'chapter-opening').flatMap((p) => p.items);

describe.each(hands)('%s', (typeface) => {
  it('has every letter of the languages of western and central Europe', async () => {
    const { family } = readingStyle({ typeface });
    const faces = await loadFaces([{ key: 'roman', ...family!.faces.roman }], loadBundledFont);
    const letters =
      'ÀÂÄÅÆÇÉÈÊËÍÑÓÔÖØÚÜŒŠŽŁĄĘĆŃŚŹŻČŘĚŮŐŰßàâäåæçéèêëíñóôöøúüœšžłąęćńśźżčřěůőű0123456789';
    expect(
      Array.from(letters + '.,;:!?‘’“”–—()&£€').filter((c) => !faces.get('roman')!.covers(c)),
    ).toEqual([]);
  });

  it('puts every line of text on a line of the paper', async () => {
    const { layout } = await write({ typeface, paper: 'ruled' });
    const { first, spacing } = layout.ruling!;
    for (const page of layout.pages) {
      if (page.kind !== 'body' && page.kind !== 'chapter-opening') continue;
      for (const item of page.items) {
        // Folios and running heads stand outside the lines.
        if (item.type !== 'glyphs' || item.y < first - 2 || item.y > 520) continue;
        const above = (first - item.y) / spacing;
        expect(Math.abs(above - Math.round(above))).toBeLessThan(0.12);
      }
    }
  });
});

describe('handwriting', () => {
  it('underlines for emphasis, twice for strong, and stays in one face', async () => {
    const strokes = async (styles: ('bold' | 'italic')[], typeface: 'mynerve' | 'caveat') => {
      const words = { text: 'and these are stressed', styles };
      const items = bodyOf(
        (await write({ typeface }, note({ text: 'Plain words ' }, words))).layout,
      );
      const faces = new Set(items.flatMap((item) => (item.type === 'glyphs' ? [item.font] : [])));
      return [items.filter((item) => item.type === 'path').length, [...faces]];
    };
    // The chapter begins with a stroke in any case.
    expect(await strokes([], 'mynerve')).toEqual([1, ['roman']]);
    expect(await strokes(['italic'], 'mynerve')).toEqual([2, ['roman']]);
    expect(await strokes(['bold'], 'mynerve')).toEqual([3, ['roman']]);
    // This one has a bold of its own.
    expect(await strokes(['bold'], 'caveat')).toEqual([1, ['roman', 'bold']]);
  });

  it('is the same after writing as when it is set afresh', async () => {
    let book = identified(notes);
    const { typesetter } = await write({ typeface: 'caveat', paper: 'ruled' }, book);
    const live = typesetter.edit(book);
    for (const id of [...texts(book).keys()].slice(0, 6)) {
      book = edited(book, id, ([head, ...rest]) => [
        { ...head!, text: `${head!.text} and more of it, enough for another line or so` },
        ...rest,
      ]);
      live.update(book, { writing: id });
      expect(live.update(book).changedPages).toEqual([]);
    }
    expect(live.layout).toEqual(typesetter.layout(book));
  });
});

describe('a personal font', () => {
  it('is brought to the size of the others', async () => {
    const data = await loadBundledFont('CedarvilleCursive-Regular.ttf');
    const font = readPersonalFont(data);
    expect(font.name).toBe('Cedarville Cursive');
    expect(font.missing).toBe('');
    expect(font.family.faces.roman.scale).toBeCloseTo(1.1, 1);
    const style = readingStyle({ typeface: 'personal' }, font);
    const loadFont = withPersonalFonts(loadBundledFont, [font]);
    const typesetter = await BookTypesetter.create({ loadFont, book: notes, style });
    expect(typesetter.layout(notes).fonts.some(({ file }) => file === font.file)).toBe(true);
  });

  it('sets a book as designed when there is none', () => {
    expect(readingStyle({ typeface: 'personal' })).toEqual(readingStyle({}));
  });

  it('says what is wrong with a file that cannot be used', async () => {
    const data = new Uint8Array(await loadBundledFont('PatrickHand-Regular.ttf'));
    const bytes = (text: string) => new TextEncoder().encode(text.padEnd(64, '\0'));
    const without = (table: string): Uint8Array => {
      const copy = data.slice();
      const at = Buffer.from(copy.buffer).indexOf(table, 12, 'latin1');
      copy.set([90, 90, 90, 90], at);
      return copy;
    };
    for (const [file, message] of [
      [new Uint8Array(), /not a font file/],
      [bytes('%PDF-1.7'), /not a font file/],
      [bytes('wOF2'), /TTF or OTF/],
      [data.slice(0, data.length / 2), /incomplete/],
      [without('cmap'), /"cmap"/],
      [without('glyf'), /no outlines/],
    ] as const) {
      expect(() => readPersonalFont(file)).toThrow(FontFileError);
      expect(() => readPersonalFont(file)).toThrow(message);
    }
  });

  it('survives files with bytes that have been spoilt', async () => {
    const data = new Uint8Array(await loadBundledFont('LaBelleAurore-Regular.ttf'));
    let state = 11;
    const next = (n: number): number => (state = (state * 48271) % 2147483647) % n;
    for (let n = 0; n < 60; n++) {
      const spoilt = data.slice();
      for (let i = 0; i < 40; i++) spoilt[next(n % 2 ? 1200 : spoilt.length)] = next(256);
      try {
        const { family } = readPersonalFont(spoilt);
        expect(family.faces.roman.scale).toBeGreaterThan(0);
      } catch (error) {
        expect(error).toBeInstanceOf(FontFileError);
      }
    }
  });
});
