import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Block } from '@turner/core';
import { parseGutenbergHtml } from '../src/index.ts';
import { blockText, sectionText, wordsOf } from './helpers.ts';

const directory = new URL('../../../books/age-of-innocence/', import.meta.url);
const html = readFileSync(new URL('source.html', directory), 'utf8');
const { meta } = JSON.parse(readFileSync(new URL('../overrides/541.json', directory), 'utf8'));
const book = parseGutenbergHtml(html, meta);

it('finds the metadata', () => {
  expect(book.meta).toMatchObject({
    title: 'The Age of Innocence',
    author: 'Edith Wharton',
    language: 'en',
    year: 1920,
    source: { id: '541' },
  });
});

it('has two parts and thirty-four chapters, and nothing else', () => {
  const labels = (kind: string) => book.sections.filter((s) => s.kind === kind).map((s) => s.label);
  expect(labels('part')).toEqual(['Book I', 'Book II']);
  expect(labels('chapter')).toHaveLength(34);
  expect(labels('chapter')[33]).toBe('XXXIV');
  expect(book.sections).toHaveLength(36);
  expect(book.sections.findIndex((s) => s.label === 'Book II')).toBe(19);
});

it('contains every word of the narrative in order', () => {
  // Deliberately cruder than the parser: cut at landmarks, delete headings, delete tags.
  const narrative = html
    .slice(html.indexOf('<a id="chap01">'), html.indexOf('<a id="note">'))
    .replace(/<h[1-6][\s\S]*?<\/h[1-6]>/g, ' ')
    .replace(/<div class="pg_body_wrapper">\s*8\s*<\/div>/, ' ') // A page number left in the source.
    .replace(/<\/?i>/g, '')
    .replace(/<[^>]*>/g, ' ');
  const expected = wordsOf(narrative);
  expect(expected.length).toBeGreaterThan(100_000);
  expect(wordsOf(book.sections.map(sectionText).join('\n'))).toEqual(expected);
});

it('leaves no typewriter punctuation and no unbalanced quotations', () => {
  for (const { blocks } of book.sections) {
    blocks.forEach((block, i) => {
      const text = blockText(block);
      expect(text).not.toMatch(/["'`]|--|\.\.|\s[”’](\s|$)|[“‘](\s|$)/);
      const opened = text.split('“').length - text.split('”').length;
      const next: Block | undefined = blocks[i + 1];
      const continues = opened === 1 && next !== undefined && blockText(next).startsWith('“');
      expect(opened === 0 || continues, text).toBe(true);
    });
  }
});

it('keeps italics, accents and scene breaks', () => {
  const first = book.sections[1]!;
  const italics = first.blocks.flatMap((b) =>
    b.type === 'paragraph' ? b.inlines.filter((r) => r.styles?.includes('italic')) : [],
  );
  expect(italics[1]?.text).toBe('M’ama');
  expect(book.sections.map(sectionText).join()).toContain('M.\u00a0Rivière');
  const breaks = book.sections.flatMap((s) => s.blocks).filter((b) => b.type === 'break');
  expect(breaks).toHaveLength(15);
});

it('matches the committed book.json', () => {
  expect(JSON.parse(readFileSync(new URL('book.json', directory), 'utf8'))).toEqual(book);
});
