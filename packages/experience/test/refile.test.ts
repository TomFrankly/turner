import type { ShelfBook } from '@turner/core';
import { file, UNFILED_DRAWER } from '@turner/library';
import { expect, it } from 'vitest';
import { type Cabinetful, withBook, withNote, withTag } from '../src/refile.ts';

const book = (title: string): ShelfBook => ({ id: title, title, author: '' });
const [pie, rain, loose] = [book('Pie'), book('Rain'), book('Loose')];
const cooking = { id: 'c', title: 'Cooking', color: '#c0392b', icon: { emoji: '🍳' } };
const travel = { id: 't', title: 'Travel' };
const notes = [
  { book: pie, tagIds: ['c'] },
  { book: rain, tagIds: ['c', 't'] },
  { book: loose, tagIds: [] },
];
const cabinet: Cabinetful = {
  books: notes.map((note) => note.book),
  filing: file(notes, [cooking, travel], { unfiled: 'Elsewhere' }),
};

it('files a new note as its source is going to', () => {
  const made = book('Bread');
  const filed = [...notes, { book: made, tagIds: ['c'] }];
  expect(withNote(cabinet, made, ['c'])).toEqual({
    books: filed.map((note) => note.book),
    filing: file(filed, [cooking, travel], { unfiled: 'Elsewhere' }),
  });
  // Once the source has told of it too, it is not there twice.
  const again = withNote(withNote(cabinet, made, ['c']), made, ['c']);
  expect(again.books).toHaveLength(4);
});

it('files a note without a tag under none, with the title that drawer has', () => {
  const { filing } = withNote(cabinet, book('Bread'), []);
  expect(filing.drawers.at(-1)).toMatchObject({ id: UNFILED_DRAWER, title: 'Elsewhere', count: 2 });
});

it('adds an empty drawer, and renames one without losing what is in it or on it', () => {
  const garden = { id: 'g', title: 'Garden', color: '#4d8b57' };
  expect(withTag(cabinet, garden).filing.drawers.map(({ id, count }) => [id, count])).toEqual([
    ['c', 2],
    ['g', 0],
    ['t', 1],
    [UNFILED_DRAWER, 1],
  ]);
  const { filing } = withTag(cabinet, { id: 'c', title: 'Zest' });
  expect(filing).toEqual(
    file(notes, [{ ...cooking, title: 'Zest' }, travel], { unfiled: 'Elsewhere' }),
  );
});

it('files a note with another title in the same drawers, among its new neighbours', () => {
  const renamed = { ...rain, title: 'Quince' };
  const now = notes.map((note) => (note.book === rain ? { ...note, book: renamed } : note));
  const { books, filing } = withBook(cabinet, renamed);
  expect(books).toEqual([pie, renamed, loose]);
  expect(filing).toEqual(file(now, [cooking, travel], { unfiled: 'Elsewhere' }));
});
