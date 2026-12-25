import { Folios, type LayoutSummary } from '@turner/reading';
import { describe, expect, it } from 'vitest';
import { inWords, Timeline } from '../src/timeline.ts';

/** One page: what it belongs to, and the number printed on it. */
type Leaf = [section: string, folio: string | null];

const PAGES: Leaf[] = [
  ['@half-title', null], // 0
  ['@half-title', null],
  ['@title', null], // 2
  ['@copyright', null],
  ['@contents', null], // 4
  ['preface', null], // blank before the preface
  ['preface', 'vii'], // 6
  ['preface', 'viii'],
  ['preface', 'ix'], // 8
  ['preface', 'x'],
  ['one', null], // 10, a chapter opening
  ['one', '2'],
  ['one', '3'], // 12
  ['two', null], // opens on a left-hand page
  ['two', '5'], // 14
  ['three', null], // blank
  ['three', null], // 16
  ['three', '8'],
  ['three', '9'], // 18
  ['@colophon', null],
  ['@colophon', null], // 20
  ['@blank', null],
];

function summary(starts = true): LayoutSummary {
  const sections = [...new Set(PAGES.map(([section]) => section))];
  const entry = (sectionId: string, label: string, pageIndex: number) => ({
    sectionId,
    label,
    depth: 0,
    pageIndex,
    folio: PAGES[pageIndex]![1],
  });
  return {
    pageCount: PAGES.length,
    folios: PAGES.map(([, folio]) => folio),
    toc: [
      entry('preface', 'Preface', 6),
      entry('one', 'I · Down the Rabbit-Hole', 10),
      { ...entry('two', 'II', 13), division: 'Chapter' },
      entry('three', 'Epilogue', 16),
    ],
    trim: { width: 1, height: 1 } as LayoutSummary['trim'],
    ...(starts && {
      starts: {
        sections,
        section: PAGES.map(([section]) => sections.indexOf(section)),
        offset: PAGES.map(() => 0),
      },
    }),
  };
}

const timeline = (singlePage = false, starts = true) => {
  const book = summary(starts);
  return new Timeline(book, new Folios(book.folios), singlePage);
};
const words = (line: Timeline, page: number) => {
  const name = line.nameOf(page);
  return [name.chapter, inWords(name)].filter(Boolean).join(', ');
};

describe('names along the timeline', () => {
  it('names every opening from cover to cover', () => {
    const line = timeline();
    const names = Array.from({ length: line.length + 1 }, (_, leaf) =>
      words(line, line.pageAt(leaf)),
    );
    expect(names).toEqual([
      'Half title',
      'Title page',
      'Contents',
      'Preface, page vii',
      'Preface, pages viii–ix',
      'I · Down the Rabbit-Hole, pages x, 1',
      'I · Down the Rabbit-Hole, pages 2–3',
      'Chapter II, pages 4–5',
      'Epilogue, pages 6–7',
      'Epilogue, pages 8–9',
      'Colophon',
      'End of the book',
    ]);
  });

  it('names the one page in view on a narrow screen', () => {
    const line = timeline(true);
    expect(words(line, 5)).toBe('Blank page');
    expect(words(line, 9)).toBe('Preface, page x');
    expect(words(line, 10)).toBe('I · Down the Rabbit-Hole, page 1');
    expect(words(line, 13)).toBe('Chapter II, page 4');
    expect(words(line, 19)).toBe('Colophon');
  });

  it('gives no numbers beyond the last printed one when the layout does not say what follows', () => {
    const line = timeline(false, false);
    expect(words(line, 0)).toBe('Front matter');
    expect(words(line, 18)).toBe('Epilogue, pages 8–9');
    expect(inWords(line.nameOf(20))).toBe('');
  });

  it('is silent about a chapter in a book that has none', () => {
    const book = { ...summary(false), toc: [], folios: ['1', '2'], pageCount: 2 };
    expect(words(new Timeline(book, new Folios(book.folios)), 0)).toBe('page 1');
  });
});

describe('moving along the timeline', () => {
  it('goes to a page and back to the same place on the line', () => {
    for (const single of [false, true]) {
      const line = timeline(single);
      for (let leaves = 0; leaves <= line.length; leaves += line.step)
        expect(line.leavesTo(line.pageAt(leaves))).toBe(leaves);
      expect(line.shareOf(PAGES.length - 1)).toBe(1);
    }
  });

  it('reaches both sides of a leaf when one page is in view', () => {
    expect(timeline(true).pageAt(6.5)).toBe(13);
    expect(timeline().pageAt(6.6)).toBe(14);
  });

  it('is drawn to the start of a chapter from a few pixels away', () => {
    const line = timeline(true);
    const width = 2100;
    const ticks = line.ticks(width);
    expect(ticks).toHaveLength(4);
    const start = line.shareOf(13) * width;
    expect(line.pageUnder(start + 4, width, ticks)).toBe(13);
    expect(line.pageUnder(start + 100, width, ticks)).toBe(14);
  });

  it('leaves the pages between crowded chapters within reach', () => {
    const line = timeline(true);
    const width = 60;
    const ticks = line.ticks(width);
    const reached = new Set<number>();
    for (let x = 0; x <= width; x += 0.5) reached.add(line.pageUnder(x, width, ticks));
    expect(reached.size).toBe(PAGES.length);
  });

  it('thins the ticks, keeping parts before chapters', () => {
    const book = summary();
    const toc = Array.from({ length: 21 }, (_, i) => ({
      sectionId: `s${i}`,
      label: '',
      depth: i === 11 ? 0 : 1,
      pageIndex: i,
      folio: null,
    }));
    const line = new Timeline({ ...book, toc }, new Folios([]), true);
    const ticks = line.ticks(100);
    expect(ticks.length).toBeLessThan(12);
    expect(ticks.map(({ page }) => page)).toContain(11);
    ticks.slice(1).forEach((tick, i) => {
      expect((tick.at - ticks[i]!.at) * 100).toBeGreaterThanOrEqual(8);
    });
  });
});
