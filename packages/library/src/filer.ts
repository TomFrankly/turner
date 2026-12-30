import type { ShelfBook } from '@turner/core';
import type { FilingTag } from './file.ts';

/**
 * Puts new notes and drawers where a library comes from. What the source cannot do is left out, and is then not offered.
 * Every method rejects with an `Error` whose message can be shown to the reader.
 *
 * What there is may change: a source that turns out to refuse something takes the method away. So look for a method each time
 * the books are set and after each rejection, and call it on this object rather than keep it.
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
  /** Makes a tag, which is a drawer. `color` is a CSS colour, `icon` an emoji. */
  createTag?(tag: { title: string; color?: string; icon?: string }): Promise<FilingTag>;
  /** Resolves once the source has the new title. */
  renameTag?(id: string, title: string): Promise<void>;
  /** Puts an emoji in the place of whatever icon the tag has. Resolves once the source has it. */
  setTagIcon?(id: string, emoji: string): Promise<void>;
}
