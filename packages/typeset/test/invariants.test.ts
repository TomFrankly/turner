import { existsSync, readFileSync } from 'node:fs';
import type { Block, Book, LaidOutBook, Page } from '@octavo/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadBundledFont } from '../src/node.ts';
import { measureBook, type MeasuredLine } from '../src/report.ts';
import { pageMetrics } from '../src/style.ts';
import { BookTypesetter } from '../src/typesetter.ts';
import { fixture } from './fixture.ts';

const novel = new URL('../../../books/age-of-innocence/book.json', import.meta.url);
const cases: [string, Book][] = [['a specimen of every construct', fixture]];
if (existsSync(novel))
  cases.push(['a whole novel', JSON.parse(readFileSync(novel, 'utf8')) as Book]);

const plain = (blocks: Block[]): string =>
  blocks
    .map((b) => {
      if (b.type === 'quote') return plain(b.blocks);
      if (b.type === 'verse') return b.lines.flatMap((l) => l.inlines.map((i) => i.text)).join('');
      return b.type === 'break' ? '' : b.inlines.map((i) => i.text).join('');
    })
    .join('');
const squeeze = (text: string): string => text.replace(/[\s\u00a0\u00ad]/g, '');

describe.each(cases)('%s', (_, book) => {
  let typesetter: BookTypesetter;
  let laidOut: LaidOutBook;
  let lines: MeasuredLine[];
  const onPage = new Map<number, MeasuredLine[]>();
  beforeAll(async () => {
    typesetter = await BookTypesetter.create({ loadFont: loadBundledFont });
    laidOut = typesetter.layout(book);
    lines = measureBook(laidOut, typesetter.style, typesetter.faces());
    for (const l of lines) onPage.set(l.page, [...(onPage.get(l.page) ?? []), l]);
  }, 60_000);

  const isText = (page: Page | undefined): boolean =>
    page?.kind === 'body' || page?.kind === 'chapter-opening';

  it('loses no text and repeats none', () => {
    const { firstBaseline, leading, lines: depth } = pageMetrics(typesetter.style);
    const foot = firstBaseline + (depth + 0.5) * leading;
    for (const section of book.sections) {
      if (section.blocks.length === 0) continue;
      const set = laidOut.pages
        .filter((p) => p.sectionId === section.id)
        .flatMap((p) => p.items)
        // Heads and folios stand outside the text block; headings are not in `blocks`.
        .filter((i) => i.type === 'glyphs' && i.y > firstBaseline - 6 && i.y < foot)
        .map((i) => (i.type === 'glyphs' ? i.text : ''))
        .join('');
      const heading = squeeze(`${section.label ?? ''}${section.title ?? ''}`);
      const opening =
        laidOut.pages.find((p) => p.sectionId === section.id)!.kind === 'chapter-opening';
      expect(squeeze(set)).toBe((opening ? heading : '') + squeeze(plain(section.blocks)));
    }
  });

  it('fills every justified line exactly', () => {
    const { margins, trim } = typesetter.style;
    const body = lines.filter((l) => !l.last && l.spaces.length > 0);
    expect(body.length).toBeGreaterThan(100);
    const off = body.filter((l) => {
      const edge = trim.width - (l.page % 2 === 0 ? margins.outer : margins.inner);
      const inset = edge - l.right;
      // Quotations are set in by a pica and a half of the type size on both sides.
      return Math.min(Math.abs(inset), Math.abs(inset - 1.5 * typesetter.style.fontSize)) > 0.05;
    });
    expect(off.map((l) => l.text)).toEqual([]);
  });

  it('keeps word spaces readable', () => {
    const mean = lines
      .filter((l) => !l.last && l.spaces.length > 0)
      .map((l) => l.spaces.reduce((a, b) => a + b) / l.spaces.length)
      .sort((a, b) => a - b);
    expect(mean[0]!).toBeGreaterThan(0.14);
    expect(mean[Math.floor(mean.length * 0.98)]!).toBeLessThan(0.42);
  });

  it('never ends more than two lines running in a hyphen', () => {
    let run = 0;
    for (const l of lines) {
      run = l.text.endsWith('\u00ad') ? run + 1 : 0;
      expect(run).toBeLessThanOrEqual(2);
    }
  });

  it('leaves no widows or orphans', () => {
    const stranded: string[] = [];
    for (const [index, here] of onPage) {
      const next = onPage.get(index + 1);
      if (!next || laidOut.pages[index + 1]!.kind !== 'body') continue;
      if (here.at(-1)!.last) continue;
      if (next[0]!.last) stranded.push(next[0]!.text);
      if (here.length > 1 && here.at(-2)!.last) stranded.push(here.at(-1)!.text);
    }
    expect(stranded).toEqual([]);
  });

  it('gives facing pages the same depth', () => {
    for (const page of laidOut.pages) {
      const facing = laidOut.pages[page.index + 1];
      const after = laidOut.pages[page.index + 2];
      // Only where the text runs on past the spread do both pages have to be full.
      if (
        page.index % 2 === 0 ||
        !isText(page) ||
        facing?.kind !== 'body' ||
        after?.kind !== 'body'
      )
        continue;
      expect(onPage.get(facing.index)!.at(-1)!.row).toBe(onPage.get(page.index)!.at(-1)!.row);
    }
  });

  it('keeps ink inside the page and text inside the margins', () => {
    const { margins, trim } = typesetter.style;
    for (const page of laidOut.pages) {
      const left = page.index % 2 === 0 ? margins.inner : margins.outer;
      const right = trim.width - (page.index % 2 === 0 ? margins.outer : margins.inner);
      for (const item of page.items) {
        if (item.type !== 'glyphs') continue;
        // Hanging punctuation may reach a little beyond; an initial's quotation mark further.
        const reach = item.font === 'display' ? 20 : 7;
        expect(Math.min(...item.xs)).toBeGreaterThan(left - reach);
        expect(Math.max(...item.xs)).toBeLessThan(right + 1);
        expect(item.y).toBeGreaterThan(20);
        expect(item.y).toBeLessThan(trim.height - 20);
      }
    }
  });

  it('is bound like a book', () => {
    const { pages } = laidOut;
    expect(pages.length % 2).toBe(0);
    pages.forEach((p, i) => expect(p.index).toBe(i));
    for (const p of pages) {
      if (p.kind === 'blank') expect(p.items).toEqual([]);
      if (p.kind === 'title' || p.kind === 'part') expect(p.index % 2).toBe(0);
    }
    const first = pages.find((p) => p.folio === '1' || p.folio === '3')!;
    expect(first.index % 2).toBe(0);
    for (const entry of laidOut.toc)
      expect(pages[entry.pageIndex]!.sectionId).toBe(entry.sectionId);
  });

  it('survives serialisation', () => {
    expect(JSON.parse(JSON.stringify(laidOut))).toEqual(laidOut);
  });
});
