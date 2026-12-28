import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { markdownToBlocks, markdownToBook, readFrontMatter } from '../src/index.ts';

const FIXTURES = new URL('../fixtures/cabinet/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, FIXTURES), 'utf8');

const tags = JSON.parse(read('tags.json')) as { title: string; icon: string; color: string }[];
const names = readdirSync(FIXTURES).filter((name) => name.endsWith('.md'));
const tagsOf = (source: string) =>
  /^tags: \[(.*)\]$/m.exec(source)![1]!.split(', ').filter(Boolean);

describe('the notes for the filing cabinet', () => {
  it.each(names)('%s is read whole', (name) => {
    const source = read(name);
    const { title, date } = readFrontMatter(source);
    expect(title).toBeTruthy();
    expect(date).toMatch(/^202[4-6]-\d\d-\d\d$/);

    const dropped: unknown[] = [];
    const book = markdownToBook(source, {}, { onDrop: (...what) => dropped.push(what) });
    expect(dropped).toEqual([]);
    expect(book.meta.title).toBe(title);
    expect(book.sections.length).toBeGreaterThan(0);

    const known = tags.map((tag) => tag.title);
    for (const tag of tagsOf(source)) expect(known).toContain(tag);
  });

  it('have titles of their own', () => {
    const titles = names.map((name) => readFrontMatter(read(name)).title);
    expect(new Set(titles).size).toBe(names.length);
  });

  it('fill drawers unevenly, some of them several, and leave a few notes out', () => {
    const filed = names.map((name) => tagsOf(read(name)));
    const sizes = tags.map(({ title }) => filed.filter((of) => of.includes(title)).length);
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(20);
    expect(Math.min(...sizes)).toBe(2);
    expect(filed.some((of) => of.length > 2)).toBe(true);
    expect(filed.filter((of) => of.length === 0)).toHaveLength(2);
  });

  it('have all the kinds of block that a note is likely to have', () => {
    const kinds = new Set(names.flatMap((name) => markdownToBlocks(read(name)).map((b) => b.type)));
    for (const kind of [
      'heading_1',
      'heading_2',
      'bulleted_list_item',
      'numbered_list_item',
      'to_do',
      'quote',
      'callout',
      'code',
      'table',
      'equation',
      'divider',
    ]) {
      expect(kinds).toContain(kind);
    }
  });
});
