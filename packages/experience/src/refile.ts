import type { ShelfBook } from '@turner/core';
import { file, type FiledNote, type Filing, type FilingTag, UNFILED_DRAWER } from '@turner/library';

export interface Cabinetful {
  books: readonly ShelfBook[];
  filing: Filing;
}

/** What is in a cabinet, taken out of its folders so that something can be changed before it is filed again. */
function takeOut({ books, filing }: Cabinetful) {
  const tagIds = new Map<string, string[]>(books.map(({ id }) => [id, []]));
  const tags: FilingTag[] = [];
  let unfiled: string | undefined;
  for (const { folders, count: _, ...tag } of filing.drawers) {
    if (tag.id === UNFILED_DRAWER) {
      unfiled = tag.title;
      continue;
    }
    tags.push(tag);
    for (const { bookIds } of folders) for (const id of bookIds) tagIds.get(id)?.push(tag.id);
  }
  const notes: FiledNote[] = books.map((book) => ({ book, tagIds: tagIds.get(book.id)! }));
  return { notes, tags, options: unfiled === undefined ? {} : { unfiled } };
}

/** With a note more, or with another in its place if there is one with this id. */
export function withNote(
  cabinet: Cabinetful,
  book: ShelfBook,
  tagIds: readonly string[],
): Cabinetful {
  const { notes, tags, options } = takeOut(cabinet);
  const all = [...notes.filter((note) => note.book.id !== book.id), { book, tagIds }];
  return { books: all.map((note) => note.book), filing: file(all, tags, options) };
}

/** With other details of a note that stays in its drawers. */
export function withBook(cabinet: Cabinetful, book: ShelfBook): Cabinetful {
  const { notes, tags, options } = takeOut(cabinet);
  const all = notes.map((note) => (note.book.id === book.id ? { ...note, book } : note));
  return { books: all.map((note) => note.book), filing: file(all, tags, options) };
}

/** With a drawer more, or with another title and colour on the one with this id. */
export function withTag(cabinet: Cabinetful, tag: FilingTag): Cabinetful {
  const { notes, tags, options } = takeOut(cabinet);
  const known = tags.find(({ id }) => id === tag.id);
  const all = [...tags.filter(({ id }) => id !== tag.id), { ...known, ...tag }];
  return { ...cabinet, filing: file(notes, all, options) };
}
