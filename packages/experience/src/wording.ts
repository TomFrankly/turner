/** What is said to the reader about the furniture and what is kept in it. */
export interface Wording {
  /** Of the picture, for those who cannot see it. */
  picture: string;
  /** The first thing to do, after "Click" or "Tap", and the name under which it is remembered as learned. */
  first: { skill: string; text: string };
  back: { label: string; title: string };
  find: { label: string; placeholder: string; found: string; none: string };
  /** The list of everything. */
  list: string;
  /** The panel of choices, and its button. */
  options: { label: string; title: string };
  /** The choice of surroundings without a room. */
  alone: string;
  /** The choice to read here and not at the desk. */
  near: string;
  failure: string;
}

export const CABINET_WORDING: Wording = {
  picture: 'Filing cabinet',
  first: { skill: 'drawer', text: 'a drawer to open it' },
  back: { label: 'To the folder', title: 'Put the notebook back (Esc)' },
  find: {
    label: 'Find a note by title',
    placeholder: 'Find a note',
    found: 'Notes found',
    none: 'No such note',
  },
  list: 'In view',
  options: { label: 'View', title: 'How the cabinet is shown' },
  alone: 'Cabinet only',
  near: 'By the cabinet',
  failure: 'The notebook could not be opened. Try it once more.',
};

export const SHELF_WORDING: Wording = {
  picture: 'Bookshelves',
  first: { skill: 'take', text: 'a book to take it down' },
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
  near: 'By the shelves',
  failure: 'The book could not be opened. Try it once more.',
};
