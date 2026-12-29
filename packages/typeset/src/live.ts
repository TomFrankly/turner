import type { Book, LaidOutBook } from '@turner/core';
import type { PageCarets } from './carets.ts';

export interface LayoutChange {
  layout: LaidOutBook;
  /** Parallel to `layout.pages`. */
  carets: PageCarets[];
  /** Pages that look different from before, in order. Pages past the end of the layout are gone. */
  changedPages: number[];
}

export interface UpdateOptions {
  /**
   * The block with the caret in it. Its lines are then filled one after the other and the pages before it
   * are left alone, so that nothing the writer has passed moves about. Leave it out once the caret has left
   * the text, and lines and pages are divided as well as they can be.
   */
  writing?: string | undefined;
}

/** A book that is being edited: set once, then again after every change in the time the change takes. */
export interface LiveLayout {
  readonly layout: LaidOutBook;
  readonly carets: PageCarets[];
  /** `book` is the whole book as it is now. What has not changed is recognised by its content. */
  update(book: Book, options?: UpdateOptions): LayoutChange;
}
