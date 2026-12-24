import type { Block, Book, DisplayItem, LaidOutBook } from '@turner/core';
import { describe, expect, it } from 'vitest';
import {
  anchorOfPage,
  createTypesetter,
  pageOfAnchor,
  readingSizes,
  readingStyle,
  resolveStyle,
  typefaces,
  type ReadingChoices,
} from '../src/index.ts';
import { loadBundledFont } from '../src/node.ts';
import { pageMetrics } from '../src/style.ts';
import { fixture } from './fixture.ts';
import { manyNotes, notes } from './notes.ts';

const lay = async (book: Book, choices: ReadingChoices = {}): Promise<LaidOutBook> =>
  (
    await createTypesetter({ loadFont: loadBundledFont, book, style: readingStyle(choices) })
  ).layout(book);

/** Text in the order of the source. */
function source(value: Block | Block[]): string {
  if (Array.isArray(value)) return value.map(source).join('');
  switch (value.type) {
    case 'quote':
      return source(value.blocks);
    case 'callout':
      return (value.icon ?? '') + source(value.blocks);
    case 'list':
      return value.items.map((i) => source(i.blocks)).join('');
    case 'verse':
      return value.lines.flatMap((l) => l.inlines.map((i) => i.text)).join('');
    case 'break':
    case 'divider':
      return '';
    case 'equation':
      return value.text ?? value.tex;
    case 'table':
      return (
        value.rows
          .flat(2)
          .map((i) => i.text)
          .join('') + (value.caption ?? []).map((i) => i.text).join('')
      );
    case 'code':
    case 'image':
      return (
        (value.type === 'code' ? value.text : '') +
        (value.caption ?? []).map((i) => i.text).join('')
      );
    default:
      return value.inlines.map((i) => i.text).join('');
  }
}

/** How often each letter occurs. Wrapped cells of a table interleave, so order cannot be compared. */
function letters(text: string): Record<string, number> {
  const count: Record<string, number> = {};
  for (const c of text.replace(/[^\p{L}\p{Extended_Pictographic}]/gu, '')) {
    count[c] = (count[c] ?? 0) + 1;
  }
  return count;
}

const textOf = (items: DisplayItem[]): string =>
  items.map((i) => (i.type === 'glyphs' || i.type === 'system-text' ? i.text : '')).join('');

const grid: ReadingChoices[] = [
  ...typefaces.flatMap(({ id }) =>
    (id === 'garamond' ? [0, 1, 2, 3, 4, 5, 6] : [2, 6]).map((size) => ({ typeface: id, size })),
  ),
  ...[1, 4, 6].flatMap((size): ReadingChoices[] => [
    { size, align: 'justified', margins: 'wide', spacing: 'open' },
    { size, align: 'ragged', margins: 'narrow', spacing: 'close', hyphenation: false },
    { size, typeface: 'literata', align: 'justified', weight: 'heavy' },
  ]),
];

describe.each(grid)('$typeface size $size $align', (choices) => {
  const style = resolveStyle(readingStyle(choices));
  const { firstBaseline, leading, lines } = pageMetrics(style);
  const { margins, trim } = style;

  it.each([
    ['notes', notes],
    ['many notes', manyNotes],
    ['a specimen', fixture],
  ])('sets %s completely, inside the page, and finds its way back', async (_, book) => {
    const laidOut = await lay(book, choices);
    const plain = await lay(book);
    const last = firstBaseline + lines * leading + 0.3 * leading;

    for (const section of book.sections) {
      const pages = laidOut.pages.filter((p) => p.sectionId === section.id);
      const set = pages.flatMap((p) =>
        p.items.filter((i) => 'y' in i && i.y > margins.top - 1 && i.y < last + 0.1),
      );
      const opening = pages[0]!.kind === 'chapter-opening';
      const expected = letters(
        source(section.blocks) + (opening ? `${section.label ?? ''}${section.title ?? ''}` : ''),
      );
      // List numbers and bullets are not in the source, and hold no letters at these depths.
      expect(letters(textOf(set))).toEqual(expected);
    }

    for (const page of laidOut.pages) {
      const recto = page.index % 2 === 0;
      const left = recto ? margins.inner : margins.outer;
      const right = trim.width - (recto ? margins.outer : margins.inner);
      for (const item of page.items) {
        if (item.type === 'path') continue;
        const hang = item.type === 'glyphs' && item.font === 'display' ? 30 : 0.6 * style.fontSize;
        const x0 = item.type === 'glyphs' ? Math.min(...item.xs) : item.x;
        const x1 = item.type === 'glyphs' ? Math.max(...item.xs) : item.x + item.width;
        expect(x0).toBeGreaterThan(left - hang);
        expect(x1).toBeLessThan(right + hang);
        const bottom = item.type === 'image' ? item.y + item.height : item.y;
        expect(item.y).toBeGreaterThan(14);
        expect(bottom).toBeLessThan(trim.height - 14);
      }
    }

    // Any page of one setting is found again in the other, at the page that holds its first words.
    const [a, b] = [plain.starts!, laidOut.starts!];
    laidOut.pages.forEach((page, i) => {
      if (page.kind !== 'blank' && page.sectionId) {
        expect(pageOfAnchor(b, anchorOfPage(b, i))).toBe(i);
      }
    });
    plain.pages.forEach((page, i) => {
      if (page.kind !== 'body') return;
      const anchor = anchorOfPage(a, i);
      const found = pageOfAnchor(b, anchor);
      expect(laidOut.pages[found]!.sectionId).toBe(page.sectionId);
      expect(anchorOfPage(b, found).offset).toBeLessThanOrEqual(anchor.offset);
      if (found + 1 === laidOut.pages.length) return;
      const next = anchorOfPage(b, found + 1);
      if (next.section === anchor.section) expect(next.offset).toBeGreaterThan(anchor.offset);
    });
  });
});

it('leaves the design alone when nothing is chosen', () => {
  expect(readingStyle()).toEqual({});
  expect(readingStyle({ size: 1, typeface: 'garamond', hyphenation: true })).toEqual({});
});

it('takes more pages for larger type', async () => {
  const counts = [];
  for (const [size] of readingSizes.entries())
    counts.push((await lay(fixture, { size })).pages.length);
  expect(counts).toEqual([...counts].sort((x, y) => x - y));
  expect(counts.at(-1)!).toBeGreaterThan(1.8 * counts[1]!);
});
