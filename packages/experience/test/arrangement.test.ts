import type { ShelfBook } from '@turner/core';
import { describe, expect, it } from 'vitest';
import {
  changeShelf,
  findBooks,
  readShelfChoices,
  SHELF_OPTIONS,
  shelfStep,
} from '../src/arrangement.ts';

const book = (title: string, author: string): ShelfBook => ({ id: title, title, author });
const books = [
  book('Jane Eyre', 'Charlotte Brontë'),
  book('Emma', 'Jane Austen'),
  book('The Turn of the Screw', 'Henry James'),
  book('Alice’s Adventures in Wonderland', 'Lewis Carroll'),
];
const titles = (query: string, limit?: number) =>
  findBooks(books, query, limit).map(({ title }) => title);

describe('findBooks', () => {
  it('matches the beginnings of words in the title or the author', () => {
    expect(titles('turn')).toEqual(['The Turn of the Screw']);
    expect(titles('car ali')).toEqual(['Alice’s Adventures in Wonderland']);
    expect(titles('mma')).toEqual([]);
  });
  it('puts titles before authors', () => expect(titles('jane')).toEqual(['Jane Eyre', 'Emma']));
  it('forgives accents, apostrophes and case', () => {
    expect(titles('BRONTE')).toEqual(['Jane Eyre']);
    expect(titles("alice's")).toEqual(['Alice’s Adventures in Wonderland']);
  });
  it('finds nothing for nothing, and no more than asked', () => {
    expect(titles(' - ')).toEqual([]);
    expect(titles('jane', 1)).toHaveLength(1);
  });
});

describe('the choices for a shelf', () => {
  const usual = { sort: 'author', group: 'none', display: 'spine' } as const;
  it('go round', () => {
    for (const option of SHELF_OPTIONS) {
      let choices = changeShelf(usual, option, -1);
      expect(shelfStep(choices, option)).toBe(option.steps.length - 1);
      choices = changeShelf(choices, option, 1);
      expect(choices).toEqual(usual);
    }
  });
  it('are kept only as far as they still exist', () => {
    expect(readShelfChoices({ sort: 'title', display: 'upside down' }, usual)).toEqual({
      ...usual,
      sort: 'title',
    });
    expect(readShelfChoices('nonsense', usual)).toEqual(usual);
  });
});
