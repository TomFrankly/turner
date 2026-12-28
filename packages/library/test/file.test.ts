import { describe, expect, it } from 'vitest';
import { file, UNFILED_DRAWER, type FiledNote } from '../src/index.ts';

const note = (title: string, ...tagIds: string[]): FiledNote => ({
  book: { id: title, title, author: '' },
  tagIds,
});
const tag = { id: 't', title: 'Tag' };
const folders = (titles: string[]) =>
  file(
    titles.map((title) => note(title, 't')),
    [tag],
  ).drawers[0]!.folders;
const many = (initial: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${initial}${String.fromCharCode(97 + (i % 26))} ${i}`);

describe('drawers', () => {
  it('are the tags in natural order, and one for notes without any', () => {
    const { drawers } = file(
      [note('Both', 'b', 'a', 'b'), note('Loose'), note('Hidden tag', 'elsewhere')],
      [
        { id: 'a', title: 'Term 10', icon: { emoji: '⚓' } },
        { id: 'b', title: 'Term 9' },
        { id: 'c', title: 'Aside' },
      ],
    );
    expect(drawers.map(({ title, count }) => [title, count])).toEqual([
      ['Aside', 0],
      ['Term 9', 1],
      ['Term 10', 1],
      ['Unfiled', 2],
    ]);
    expect(drawers[0]!.folders).toEqual([]);
    expect(drawers[1]!.folders[0]!.bookIds).toEqual(['Both']);
    expect(drawers[2]!.icon).toEqual({ emoji: '⚓' });
    expect(drawers[3]!.id).toBe(UNFILED_DRAWER);
  });

  it('leave out the last one when everything has a tag', () => {
    expect(file([note('A', 't')], [tag]).drawers).toHaveLength(1);
    expect(file([], []).drawers).toEqual([]);
  });
});

describe('folders', () => {
  it('make one of a few notes, in the order of the titles without their articles', () => {
    const [only, ...others] = folders(['Émile', 'The Lamps', 'a boat', '“Dora”']);
    expect(others).toEqual([]);
    expect(only).toMatchObject({
      label: 'B–L',
      bookIds: ['a boat', '“Dora”', 'Émile', 'The Lamps'],
    });
  });

  it('keep letters whole and sizes even', () => {
    const letters = [...'ABCDEFGHIJKLMNOPRSTUVW'];
    const titles = letters.flatMap((letter, i) => many(letter, 1 + ((i * 7) % 6)));
    const plan = folders(titles);
    expect(plan.flatMap(({ bookIds }) => bookIds)).toHaveLength(titles.length);
    for (const { bookIds } of plan) {
      expect(bookIds.length).toBeGreaterThanOrEqual(4);
      expect(bookIds.length).toBeLessThanOrEqual(12);
    }
    const initials = plan.map(({ bookIds }) => new Set(bookIds.map((title) => title[0])));
    expect(initials.reduce((sum, set) => sum + set.size, 0)).toBe(letters.length);
  });

  it('divide one letter only if it is far too big', () => {
    expect(folders(many('S', 18)).map(({ label }) => label)).toEqual(['S']);
    const plan = folders([...many('B', 6), ...many('S', 60), ...many('T', 6)]);
    expect(plan[0]!.label).toBe('B');
    expect(plan.at(-1)!.label).toBe('T');
    expect(plan[1]!.label).toMatch(/^Sa–S[b-z]$/);
    expect(Math.max(...plan.map(({ bookIds }) => bookIds.length))).toBeLessThanOrEqual(12);
  });

  it('number the parts of titles that begin alike', () => {
    const plan = folders(Array.from({ length: 30 }, (_, i) => `Meeting ${i + 1}`));
    expect(plan.map(({ label, bookIds }) => [label, bookIds.length])).toEqual([
      ['Mee 1', 10],
      ['Mee 2', 10],
      ['Mee 3', 10],
    ]);
    expect(plan[0]!.bookIds[1]).toBe('Meeting 2');
  });

  it('put digits and symbols first, and take any script', () => {
    const plan = folders(['Ångström', '24 hours', '🙂', '', 'Яхта', '海', 'かもめ', 'Øre', 'Æon']);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.label).toMatch(/^#–/);
    expect(plan[0]!.bookIds.slice(0, 6).sort()).toEqual(
      ['', '24 hours', '🙂', 'Æon', 'Ångström', 'Øre'].sort(),
    );
    const kanji = folders(
      Array.from({ length: 200 }, (_, i) => String.fromCodePoint(0x4e00 + i * 9)),
    );
    expect(kanji.every(({ bookIds }) => bookIds.length >= 4 && bookIds.length <= 12)).toBe(true);
    expect(new Set(kanji.map(({ id }) => id)).size).toBe(kanji.length);
  });

  it('are the same whatever the order of the notes, and differ in colour from their neighbours', () => {
    const titles = [...'ABCDEFGHIJKLMNOPRSTUVW'].flatMap((letter) => many(letter, 5));
    const plan = folders(titles);
    expect(folders([...titles].reverse())).toEqual(plan);
    expect(plan.some(({ color }, i) => color === plan[i + 1]?.color)).toBe(false);
    // A note at the end leaves the ids of the folders before it alone.
    expect(
      folders([...titles, 'Zebra'])
        .slice(0, 5)
        .map(({ id }) => id),
    ).toEqual(plan.slice(0, 5).map(({ id }) => id));
  });
});
