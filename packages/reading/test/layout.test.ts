import type { Block, Book, GlyphRun, Page } from '@turner/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { finish } from '@turner/typeset';
import { loadBundledFont } from '../../typeset/src/node.ts';
import { fingerprint } from '../src/layout/cache.ts';
import { difference, LayoutEngine } from '../src/layout/engine.ts';
import { Folios, sectionAt } from '../src/layout/folios.ts';
import { pageText } from '../src/layout/page-text.ts';

describe('Folios', () => {
  // half-title, blank, title, copyright, contents (roman), blank, chapter opening, body, body, blank
  const folios = new Folios([null, null, null, null, 'v', null, null, '2', '3', null]);

  it('numbers unnumbered pages from their neighbours', () => {
    expect(folios.nameOf(6)).toBe('1');
    expect(folios.nameOf(9)).toBe('4');
    expect(folios.indexOf('1')).toBe(6);
  });

  it('does not count back past page one', () => {
    expect(folios.nameOf(5)).toBeNull();
    expect(folios.nameOf(0)).toBeNull();
  });

  it('finds roman folios whatever their case', () => {
    expect(folios.indexOf('V')).toBe(4);
    expect(folios.indexOf('900')).toBeUndefined();
  });

  it('describes a spread by the sides that are numbered', () => {
    expect(folios.describeSpread(4)).toBe('2–3');
    expect(folios.describeSpread(3)).toBe('1');
    expect(folios.describeSpread(0)).toBeNull();
  });
});

describe('sectionAt', () => {
  const entry = (sectionId: string, pageIndex: number) => ({
    sectionId,
    pageIndex,
    label: '',
    depth: 0,
    folio: null,
  });

  it('is the last section to begin at or before the page', () => {
    const toc = [entry('i', 8), entry('ii', 20)];
    expect(sectionAt(toc, 7)).toBeUndefined();
    expect(sectionAt(toc, 8)?.sectionId).toBe('i');
    expect(sectionAt(toc, 300)?.sectionId).toBe('ii');
  });
});

describe('pageText', () => {
  const run = (text: string, x: number, y: number): GlyphRun => ({
    type: 'glyphs',
    font: 'roman',
    size: 11,
    y,
    glyphs: [...text].map(() => 1),
    xs: [...text].map((_, i) => x + i * 5),
    text,
  });
  const page = (...items: GlyphRun[]): Page => ({ index: 0, kind: 'body', folio: null, items });

  it('mends words divided at a line end but keeps real hyphens', () => {
    expect(
      pageText(
        page(run('On a January eve-', 50, 60), run('ning in New-', 50, 75), run('York', 50, 90)),
      ),
    ).toBe('On a January evening in New-York');
  });

  it('separates runs across a gap and joins those that touch', () => {
    expect(
      pageText(
        page(run('sang', 50, 60), run('in', 80, 60), run('Faust', 95, 60), run('.', 120, 60)),
      ),
    ).toBe('sang in Faust.');
  });
});

describe('fingerprint', () => {
  it('is 64-bit FNV-1a', () => {
    // Published vectors, extended by the separator that ends each part.
    expect(finish(fingerprint())).toBe('cbf29ce484222325');
    const reference = (bytes: number[]) =>
      bytes.reduce(
        (hash, byte) => ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn,
        0xcbf29ce484222325n,
      );
    expect(BigInt(`0x${finish(fingerprint('foobar'))}`)).toBe(
      reference([...Buffer.from('foobar'), 0x1f]),
    );
  });

  it('keeps the parts apart', () => {
    expect(finish(fingerprint('ab', 'c'))).not.toBe(finish(fingerprint('a', 'bc')));
  });
});

describe('difference', () => {
  const run = (text: string, y: number): GlyphRun => ({
    type: 'glyphs',
    font: 'roman',
    size: 10,
    y,
    glyphs: [...text].map((c) => c.charCodeAt(0)),
    xs: [...text].map((_, i) => i * 5),
    text,
  });
  const page = (...items: Page['items']): Page => ({ index: 1, kind: 'body', folio: null, items });
  const [head, foot] = [run('head', 20), run('12', 380)];

  it('is nothing between pages that look the same', () => {
    const before = page(head, run('one', 100), foot);
    expect(difference(before, before, 400)).toBeNull();
    expect(difference(before, structuredClone(before), 400)).toBeNull();
    expect(difference(undefined, page(), 400)).toBeNull();
  });

  it('spans the lines that were pushed down, and neither those above nor the foot', () => {
    const before = page(head, run('one', 100), run('two', 120), run('three', 140), foot);
    const after = page(head, run('one', 100), run('two', 140), run('three', 160), foot);
    const { from, to } = difference(before, after, 400)!;
    expect(from * 400).toBeCloseTo(120 - 13);
    expect(to * 400).toBeCloseTo(160 + 13);
  });

  it('includes what has gone, and takes in the whole page if there is nothing else to go by', () => {
    const { from, to } = difference(page(head, run('one', 100)), page(head), 400)!;
    expect(from * 400).toBeCloseTo(87);
    expect(to * 400).toBeCloseTo(113);
    const mark = { type: 'path', d: 'M0 0a5 5 0 0 1 9 9', x: 1, y: 100, scale: 1 } as const;
    expect(difference(page(head), page(head, mark), 400)).toEqual({ from: 0, to: 1 });
  });

  it('spans the curves of a mark', () => {
    const mark = { type: 'path', d: 'M0,0C3,-4.5 5,6 9,.5Z', x: 1, y: 100, scale: 2 } as const;
    const { from, to } = difference(page(head), page(head, mark), 400)!;
    expect(from * 400).toBeCloseTo(100 - 9 - 2);
    expect(to * 400).toBeCloseTo(100 + 12 + 2);
  });

  it('sees letters that change without moving, and colours', () => {
    const one = run('one', 100);
    expect(difference(page(one), page({ ...one, glyphs: [1, 2, 3] }), 400)).not.toBeNull();
    expect(difference(page(one), page({ ...one, color: 'muted' }), 400)).not.toBeNull();
  });
});

describe('LayoutEngine', () => {
  beforeAll(() =>
    vi.stubGlobal('fetch', async (url: string) => {
      const font = await loadBundledFont(url.split('/').at(-1)!);
      return new Response(font);
    }),
  );
  afterAll(() => vi.unstubAllGlobals());

  const loadPicture = () => Promise.reject(new Error('There are no pictures.'));
  const paragraph = (id: string, text: string): Block => ({
    type: 'paragraph',
    id,
    inlines: [{ text }],
  });
  const book: Book = {
    meta: { title: 'Notes', author: '', language: 'en' },
    sections: [
      {
        id: 'a',
        kind: 'chapter',
        blocks: Array.from({ length: 40 }, (_, i) =>
          paragraph(`b${i}`, 'The tide clock on the wall gains fifty minutes a week. '.repeat(6)),
        ),
      },
    ],
  };
  const edited: Book = {
    ...book,
    sections: [
      {
        ...book.sections[0]!,
        blocks: book.sections[0]!.blocks.map((block, i) =>
          i === 3 ? paragraph('b3', 'Another thing altogether.') : block,
        ),
      },
    ],
  };

  it.each(['before it is asked for', 'at the same time', 'never'])(
    'gives the same first edit if it is prepared %s',
    async (when) => {
      const engine = new LayoutEngine(5, loadPicture);
      const plain = new LayoutEngine(5, loadPicture);
      for (const each of [engine, plain]) await each.open(1, { bookId: 'notes', book });
      if (when !== 'never') {
        const prepared = engine.prepareEdit(1, book);
        if (when === 'before it is asked for') await prepared;
      }
      const [result, expected] = [await engine.edit(1, edited), await plain.edit(1, edited)];
      expect(result).toEqual(expected);
      expect(result.changed.map(({ page }) => page)).toEqual(
        result.summary.folios.map((_, i) => i),
      );
      expect(result.changed.some(({ band }) => band)).toBe(true);
      expect(await engine.edit(1, book, 'b3')).toEqual(await plain.edit(1, book, 'b3'));
    },
  );

  it('has the opening of a long book to be read before the whole', async () => {
    const chapters = Array.from({ length: 12 }, (_, i) => ({
      ...book.sections[0]!,
      id: `c${i}`,
      title: `Chapter ${i}`,
    }));
    const engine = new LayoutEngine(5, loadPicture);
    let isSet = false;
    const whole = engine
      .open(1, { bookId: 'long', book: { ...book, sections: chapters } })
      .finally(() => (isSet = true));
    const opening = await engine.opening(1);
    expect(isSet).toBe(false);
    const [first] = await engine.read(1, [opening!.pageCount - 1]);
    expect(isSet).toBe(false);
    const summary = await whole;
    expect(summary.pageCount).toBeGreaterThan(3 * opening!.pageCount);
    expect(await engine.read(1, [opening!.pageCount - 1])).toEqual([first]);
    await engine.open(2, { bookId: 'notes', book });
    expect(await engine.opening(2)).toBeNull();
  });
});
