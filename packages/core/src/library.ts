/**
 * A collection of books and where they stand. Shared by the data sources, the arrangement and the 3D shelf.
 * Units are those of `physical.ts`: centimetres.
 */

/** One book in a collection, whether or not its text is available to read. */
export interface ShelfBook {
  /** Stable within its source. */
  id: string;
  title: string;
  author: string;
  year?: number;
  language?: string;
  /** Printed pages, or an estimate of them. Drives thickness. */
  pageCount?: number;
  wordCount?: number;
  /** Subject, series or any other grouping the owner uses. */
  category?: string;
  /** Artwork for the front cover. Without one the book gets a generated jacket. */
  coverUrl?: string;
  /** CSS colour for the cloth and spine. */
  color?: string;
  /** The owner's emblem for the book, which a designed cover can stamp on the cloth. */
  icon?: BookIcon;
  /** The day the book is about or was written, as an ISO 8601 date. Of use for notes; `year` is that of publication. */
  date?: string;
  /** Known trim size. Any dimension left out is derived. */
  size?: Partial<BookSize>;
  /** `cover` stands the book face out. Without a value the library's own setting applies. */
  display?: BookDisplay;
  /** How to get at the words. A book without one can be admired but not opened. */
  text?: BookText;
  /** The book's page in its source, such as a database row. */
  url?: string;
}

export type BookIcon = { emoji: string } | { url: string };

export type BookText = { kind: 'manifest'; url: string } | { kind: 'gutenberg'; id: string };

export type BookDisplay = 'spine' | 'cover';

/** A closed book, boards included. */
export interface BookSize {
  /** Spine to fore-edge. */
  width: number;
  /** Head to foot. */
  height: number;
  /** Across the spine. */
  thickness: number;
}

/** Where a library's books come from. Implementations hold no opinion on how books look. */
export interface LibrarySource {
  load(): Promise<ShelfBook[]>;
  /** Calls back whenever the collection changes. Returns a function that stops it. */
  subscribe?(listener: (books: ShelfBook[]) => void): () => void;
}

/** Inner dimensions of a bookcase and the space between bookcases. */
export interface BookcaseSpec {
  /** Clear width of a shelf. */
  shelfWidth: number;
  /** Clear height of each shelf, from the lowest up. */
  shelfHeights: number[];
  shelfDepth: number;
  /** Thickness of shelves and sides. */
  board: number;
  /** Height of the lowest shelf's top surface above the floor. */
  plinth: number;
}

/**
 * A library laid out in space. The origin is on the floor at the centre of the first bookcase's back;
 * +x runs along the wall to the right, +y up, +z out into the room, toward the reader.
 */
export interface LibraryArrangement {
  spec: BookcaseSpec;
  bookcases: BookcasePlacement[];
  books: BookPlacement[];
}

export interface BookcasePlacement {
  index: number;
  /** Centre of the back edge on the floor. */
  x: number;
  z: number;
  /** About +y; 0 faces +z. */
  rotation: number;
  /** What this bookcase holds, such as "Fiction A–F". */
  label?: string;
}

export interface BookPlacement {
  bookId: string;
  bookcase: number;
  /** 0 is the lowest shelf. */
  shelf: number;
  size: BookSize;
  display: BookDisplay;
  /**
   * In the bookcase's own frame: centre of the book's foot, in x from the bookcase's centre, y from the floor and
   * z from its back.
   */
  x: number;
  y: number;
  z: number;
  /** Sideways tilt of a book that leans on its neighbour, radians; positive leans right. */
  lean: number;
  /** Backward tilt of a book on a stand, radians. */
  recline: number;
}
