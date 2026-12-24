import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { Block, Book } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { loadBundledFont } from '../src/node.ts';
import { pageMetrics } from '../src/style.ts';
import { BookTypesetter } from '../src/typesetter.ts';

const books = new URL('../../../books/', import.meta.url);
const slugs = readdirSync(books).filter((slug) => existsSync(new URL(`${slug}/book.json`, books)));

const textOf = (blocks: Block[]): string =>
  blocks
    .map((b) => {
      if (b.type === 'quote') return textOf(b.blocks);
      if (b.type === 'verse') return b.lines.flatMap((l) => l.inlines.map((i) => i.text)).join('');
      return 'inlines' in b ? b.inlines.map((i) => i.text).join('') : '';
    })
    .join('');
const squeeze = (text: string): string => text.replace(/[\s\u00a0\u00ad]/g, '');

// The whole of one novel is examined line by line in `invariants.test.ts`.
describe('chapters at the start, middle and end of each book', async () => {
  const typesetter = await BookTypesetter.create({ loadFont: loadBundledFont });
  const { style } = typesetter;
  const { firstBaseline, leading, lines } = pageMetrics(style);

  it.each(slugs)(
    '%s',
    (slug) => {
      const whole: Book = JSON.parse(readFileSync(new URL(`${slug}/book.json`, books), 'utf8'));
      const { length } = whole.sections;
      // As far as a few pages in; and the end of the last.
      const picked = [0, length >> 1, length - 1].map((i) => {
        const section = whole.sections[i]!;
        const blocks = i === length - 1 ? section.blocks.slice(-40) : section.blocks.slice(0, 40);
        return { ...section, blocks };
      });
      const { pages } = typesetter.layout({ ...whole, sections: picked });

      for (const section of picked) {
        const set = pages
          .filter((page) => page.sectionId === section.id)
          .flatMap(({ items }) => items)
          .flatMap((item) => (item.type === 'glyphs' ? [item] : []))
          .filter(({ y }) => y > firstBaseline - 6 && y < firstBaseline + (lines + 0.5) * leading)
          .map(({ text }) => text)
          .join('');
        // The opening page has the heading too.
        expect(squeeze(set).endsWith(squeeze(textOf(section.blocks)))).toBe(true);
      }
      for (const page of pages) {
        const [left, right] =
          page.index % 2 === 0
            ? [style.margins.inner, style.trim.width - style.margins.outer]
            : [style.margins.outer, style.trim.width - style.margins.inner];
        for (const item of page.items) {
          if (item.type !== 'glyphs') continue;
          expect(Math.min(...item.xs)).toBeGreaterThan(left - (item.font === 'display' ? 20 : 7));
          expect(Math.max(...item.xs)).toBeLessThan(right + 1);
        }
      }
    },
    30_000,
  );
});
