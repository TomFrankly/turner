import type { NotionBlock } from './notion.ts';

/** Why something in the source is not, or not fully, in the book. */
export type DropReason =
  /** Notion's API, or this parser, has no text for it: a form, a button, a custom block. */
  | 'unsupported'
  /** A type this parser does not know. Any text and nested blocks were kept; its form was not. */
  | 'unrecognised'
  /** Contents that the source mentions and did not deliver. */
  | 'not-loaded'
  /** Finding one's way in Notion: breadcrumbs and tables of contents. The book has its own. */
  | 'navigation'
  /** A button's template, which is there to be copied. */
  | 'template'
  /** The word-for-word record of a meeting. See `NoteOptions.transcripts`. */
  | 'transcript'
  /** An image that `NoteOptions.imageSource` declined. Its caption was kept. */
  | 'image'
  /** Part of another page. See `NoteOptions.ownContentOnly`. */
  | 'private'
  /** Deleted. */
  | 'trashed'
  /** Mark-up that could not be made sense of, or blocks nested too deeply. */
  | 'malformed';

/** Hears of everything that is left out. `text` is its words, or a description when it has none. */
export type DropListener = (reason: DropReason, text: string, block?: NotionBlock) => void;

/** Words the book adds for itself, for books in other languages. */
export interface Labels {
  audio: string;
  database: string;
  file: string;
  image: string;
  /** In place of the title of a page that is mentioned. */
  linkedPage: string;
  notes: string;
  page: string;
  pdf: string;
  summary: string;
  transcript: string;
  untitled: string;
  video: string;
}

export const ENGLISH: Labels = {
  audio: 'Audio',
  database: 'Database',
  file: 'File',
  image: 'Image',
  linkedPage: 'a linked page',
  notes: 'Notes',
  page: 'Page',
  pdf: 'PDF',
  summary: 'Summary',
  transcript: 'Transcript',
  untitled: 'Untitled',
  video: 'Video',
};

export interface ImageSource {
  src: string;
  width?: number;
  height?: number;
}

export interface NoteOptions {
  onDrop?: DropListener;
  /**
   * Whether the main headings start chapters. `auto` (the default) does so when they divide a text long enough
   * to fill at least a page each; otherwise they are headings within one untitled section.
   */
  chapters?: 'auto' | 'always' | 'never';
  /**
   * Leaves out whatever belongs to another page: synced copies, pages and databases within the page, and the titles
   * of pages that are mentioned. Set it when the blocks were read with more access than the readers of the book
   * have, since each page has permissions of its own. The default is false.
   */
  ownContentOnly?: boolean;
  /** Includes the transcripts of meetings. They are left out by default. */
  transcripts?: boolean;
  /**
   * Where to load an image from. Addresses of images uploaded to Notion expire after an hour, so a book that is
   * kept needs its own copies. Return `null` to leave the image out and keep its caption. With the dimensions in
   * pixels, the typesetter need not load the image before it lays out the page.
   */
  imageSource?: (url: string, block: NotionBlock) => string | ImageSource | null;
  labels?: Partial<Labels>;
  /** Names the block that each part of the book is from, and says which text can be changed. See `SourceBlock`. */
  editable?: boolean;
  /**
   * Whether a block has comments, or may have. They would be lost if it were made again, so readers cannot move it, nor
   * change what is written as a whole, such as the rows of a table.
   */
  isCommented?: (id: string) => boolean;
}
