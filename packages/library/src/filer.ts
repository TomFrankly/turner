import type { ShelfBook } from '@turner/core';
import type { FilingTag } from './file.ts';

/**
 * Puts new notes and drawers where a library comes from. What the source cannot do is left out, and is then not offered.
 * Every method rejects with an `Error` whose message can be shown to the reader.
 */
export interface Filer {
  /**
   * Resolves once the source has the note. It can be read and written in from then on, and is among the notes that the
   * source gives next.
   * @param note.tagIds the drawers to file it in; none for a note without a tag
   * @param note.color CSS colour of its cover
   */
  createNote?(note: {
    title: string;
    tagIds: readonly string[];
    color?: string;
  }): Promise<ShelfBook>;
  /** Makes a tag, which is a drawer. `color` is a CSS colour. */
  createTag?(tag: { title: string; color?: string }): Promise<FilingTag>;
  /** Resolves once the source has the new title. */
  renameTag?(id: string, title: string): Promise<void>;
}
