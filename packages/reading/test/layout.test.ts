import type { GlyphRun, Page } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { finish } from '@turner/typeset';
import { fingerprint } from '../src/layout/cache.ts';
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
