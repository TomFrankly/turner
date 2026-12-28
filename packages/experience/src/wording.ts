/** What is said to the reader about the furniture and what is kept in it. */
export interface Wording {
  /** Of the picture, for those who cannot see it. */
  picture: string;
  /** After "Click" or "Tap". */
  take: string;
  back: { label: string; title: string };
  find: { label: string; placeholder: string; found: string; none: string };
  /** The list of everything. */
  list: string;
  /** The panel of choices, and its button. */
  options: { label: string; title: string };
  /** The choice of surroundings without a room. */
  alone: string;
  failure: string;
}

export const SHELF_WORDING: Wording = {
  picture: 'Bookshelves',
  take: 'a book to take it down',
  back: { label: 'To the shelf', title: 'Put the book back (Esc)' },
  find: {
    label: 'Find a book by title or author',
    placeholder: 'Find a book',
    found: 'Books found',
    none: 'No such book',
  },
  list: 'Books',
  options: { label: 'Shelves', title: 'How the books stand' },
  alone: 'Bookcase only',
  failure: 'The book could not be opened. Try it once more.',
};
