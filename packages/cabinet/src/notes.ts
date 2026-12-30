import type { BookSize, CoverArt, ShelfBook } from '@turner/core';
import {
  coilOf,
  type CoverImage,
  designNotebook,
  loadBookImages,
  type NotebookBox,
  type NotebookDesign,
  type NotebookDimensions,
  notebookBox,
  notebookDimensions,
  paintNotebook,
} from '@turner/cover';
import { estimatePageCount } from '@turner/library';
import type { ArtworkSource, RenewPicture } from '@turner/shelf';

/** What is known of a note as a thing. */
export interface Note {
  book: ShelfBook;
  design: NotebookDesign;
  dimensions: NotebookDimensions;
  box: NotebookBox;
  radius: number;
}

/** Leaves of the thinnest notebook that is made, and of the thickest that hangs in a folder. */
export const LEAVES = { least: 24, most: 90 };

export function describe(book: ShelfBook): Note {
  const leaves = Math.round(estimatePageCount(book) / 2);
  const dimensions = notebookDimensions(Math.min(LEAVES.most, Math.max(LEAVES.least, leaves)));
  return {
    book,
    design: designNotebook(book),
    dimensions,
    box: notebookBox(dimensions),
    radius: coilOf(dimensions).radius,
  };
}

/** Id of the notebook in which a new note is begun. */
export const BLANK_NOTE = 'blank-note';

/** Bare card, until the reader chooses a colour. */
export const blankNote = (): Note => {
  const note = describe({ id: BLANK_NOTE, title: '', author: '', wordCount: 0, color: '#c9a86a' });
  const { design } = note;
  // Its label is left for the reader to write on.
  return { ...note, design: { ...design, words: { ...design.words, title: '' } } };
};

const largest = notebookBox(notebookDimensions(LEAVES.most));
/** What the thickest notebook takes up, coil included, cm. */
export const LARGEST: BookSize = {
  width: largest.width,
  height: largest.height,
  thickness: largest.thickness,
};

/** Coil included, as a `BookObject` measures itself. */
export const sizeOf = ({ box: { width, height, thickness } }: Note): BookSize => ({
  width,
  height,
  thickness,
});

export interface Pictures {
  front?: CoverArt['front'];
  icon?: CoverImage;
}

/** Fetches the pictures that belong on notebooks, each once. */
export class PictureBox {
  private readonly loading = new Map<string, Promise<Pictures>>();
  private readonly abort = new AbortController();

  constructor(
    private readonly artwork: ArtworkSource | undefined,
    private readonly renewIcon: RenewPicture | undefined,
  ) {}

  /** Null where there are none to wait for. */
  of(book: ShelfBook): Promise<Pictures> | null {
    if (!this.artwork && !(book.icon && 'url' in book.icon)) return null;
    let pictures = this.loading.get(book.id);
    if (!pictures) this.loading.set(book.id, (pictures = this.load(book)));
    return pictures;
  }

  forget(bookId: string): void {
    this.loading.delete(bookId);
  }

  dispose(): void {
    this.abort.abort();
    for (const pictures of this.loading.values())
      void pictures.then(({ icon }) => icon?.bitmap.close());
    this.loading.clear();
  }

  private async load(book: ShelfBook): Promise<Pictures> {
    const { coverUrl: _, ...plain } = book;
    const { renewIcon } = this;
    const [images, art] = await Promise.all([
      loadBookImages(plain, {
        signal: this.abort.signal,
        ...(renewIcon && { renewIcon: async (failed: string) => renewIcon(book.id, failed) }),
      }),
      this.artwork?.artwork(book, sizeOf(describe(book))).catch(() => undefined),
    ]);
    return { ...(images.icon && { icon: images.icon }), ...(art?.front && { front: art.front }) };
  }
}

/** What `BookObject` wants to know of a notebook's covers. */
export interface NotebookArt {
  front: CoverArt['front'];
  /** CSS colours of the covers, of their insides, and of the coil. */
  plastic: string;
  inside: string;
  coil: string;
}

/** The covers of a notebook at reading resolution. */
export function composeNotebook(
  { design, dimensions, box }: Note,
  { front, icon }: Pictures,
  pixelsPerCm: number,
): NotebookArt {
  const { plastic, inside, coil } = design;
  if (front) return { front, plastic, inside, coil };
  const width = Math.round(box.cover.width * pixelsPerCm);
  const height = Math.round(box.cover.height * pixelsPerCm);
  const canvas = new OffscreenCanvas(width, height);
  const area = { x: 0, y: 0, width, height };
  paintNotebook(canvas.getContext('2d')!, area, design, dimensions, { icon });
  return { front: canvas, plastic, inside, coil };
}
