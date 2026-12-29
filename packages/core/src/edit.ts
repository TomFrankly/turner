import type { Block, Inline } from './book.ts';

/** What a block of text can be turned into. Headings have the levels that the book shows, which may not be the source's. */
export type TextKind =
  'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'number' | 'todo' | 'quote';

/**
 * One change that a reader made to a book whose blocks have ids. What it changes is named by those ids, and it says what
 * was there before, so that nothing is overwritten that the reader has not seen.
 */
export type BookEdit =
  | {
      type: 'text';
      id: string;
      /** The text that this change was made to: as published, or as it was in the edit before. */
      base: Inline[];
      inlines: Inline[];
    }
  | { type: 'kind'; id: string; base: TextKind; kind: TextKind }
  | { type: 'tick'; id: string; checked: boolean }
  | {
      type: 'insert';
      /** Made up by the reader's side, beginning with `NEW_ID`. Later edits may use it, also once the source has its own. */
      id: string;
      /** The block of the same parent that it follows, or `null` for the first place. */
      after: string | null;
      /** The list item, quote or callout that it is in, or `null`. */
      parent: string | null;
      kind: TextKind;
      inlines: Inline[];
      checked?: boolean;
    }
  | {
      type: 'delete';
      id: string;
      /** The text that was deleted. A block without text of its own has none. */
      base: Inline[];
    };

export const NEW_ID = 'new-';

/** How far a book's edits have come. */
export type SaveState =
  /** Everything the reader wrote is where the book comes from, or safely on its way there. */
  | { kind: 'saved' }
  | { kind: 'saving' }
  /** Kept on this device. `final`: trying again will not help, as when the reader may not change the source. */
  | { kind: 'failed'; message: string; final: boolean };

/** Where edits go. */
export interface BookSaver {
  /** Takes them in the order in which they were made. They are kept on the device before this returns. */
  save(edits: readonly BookEdit[]): void;
  /** Sends what has not been sent, as when the page is about to be hidden. */
  flush(): void;
  readonly state: SaveState;
  /** Returns a function that ends it. */
  subscribe(listener: (state: SaveState) => void): () => void;
}

/** Whether the reader may change the words of a block. */
export const isEditable = (block: Block): boolean =>
  (block.type === 'paragraph' || block.type === 'heading') && block.editable === true;
