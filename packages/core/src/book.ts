import type { EditLedger } from './edit.ts';

/**
 * Semantic book model: what a source parser produces and the typesetter consumes.
 * It carries meaning (this is a chapter, this is a letter), never appearance.
 */

export interface BookMeta {
  title: string;
  subtitle?: string;
  author: string;
  /** BCP 47 tag; selects hyphenation patterns and shaping language. */
  language: string;
  /** Year of first publication, if known. */
  year?: number;
  publisher?: string;
  /** What the book calls the sections whose label is only a numeral: "Chapter", "Sonnet". */
  division?: string;
  source?: { name: string; id?: string; url?: string };
  /** Printed as a notice. When absent, only texts from well-known public-domain libraries get one. */
  rights?: 'public-domain' | { text: string };
}

export interface Book {
  meta: BookMeta;
  sections: Section[];
  /** Which of its readers' edits are in it. */
  edits?: EditLedger;
  /**
   * Given if the source takes everything that `BookEdit` can say. Without it, only blocks marked `editable` can be changed, and
   * only texts put in, as in books made before.
   */
  writing?: {
    /** The title, if readers can change it. */
    title?: Inline[];
  };
}

export type SectionKind = 'dedication' | 'epigraph' | 'preface' | 'part' | 'chapter' | 'appendix';

export interface Section {
  id: string;
  kind: SectionKind;
  /** Ordinal as printed, e.g. "I", "XIV", "Book One". */
  label?: string;
  /** Descriptive title, when the section has one beyond its ordinal. */
  title?: string;
  /** Of the source block that `label` and `title` are from. See `SourceBlock`. */
  headingId?: string;
  blocks: Block[];
}

/** Where a block comes from, in books that can be edited. See `edit.ts`. */
export interface SourceBlock {
  /**
   * The source block that this is all of, including what is nested in it, or the last part of. New text can be put after it. A list item, quote
   * or callout begins with its own text, as a paragraph that has the same id. `editable`, on a paragraph or heading, says
   * that its words may be changed; other blocks are to be left as they are.
   */
  id?: string;
}

/** What `editable` and the like say of blocks that are more than text. All of it is missing where readers cannot write. */
interface Captioned {
  caption?: Inline[];
  /** Whether readers can write the caption, also where there is none yet. */
  captionEditable?: true;
}

export type Block = SourceBlock & BlockContent;

type BlockContent =
  | {
      type: 'paragraph';
      inlines: Inline[];
      /** Continues the thought before a quote or verse; no indent. */ continuation?: boolean;
      editable?: true;
    }
  | { type: 'heading'; level: 1 | 2 | 3; inlines: Inline[]; editable?: true }
  | { type: 'quote'; blocks: Block[]; variant?: 'letter' | 'extract' | 'inscription' }
  | { type: 'verse'; lines: VerseLine[] }
  | { type: 'attribution'; inlines: Inline[] }
  | { type: 'break'; /** Printed ornament, if any; otherwise blank space. */ ornament?: string }
  /** Has no id itself; its items do. */
  | ListBlock
  | CodeBlock
  | ImageBlock
  | TableBlock
  | EquationBlock
  /** An aside set apart from the text. `icon` is a character or emoji, when the source has one. */
  | { type: 'callout'; blocks: Block[]; icon?: string }
  /** A plain rule across the text, as opposed to the pause between scenes that `break` marks. */
  | { type: 'divider' };

export interface ListBlock {
  type: 'list';
  marker: 'bullet' | 'number' | 'todo';
  /** Number of the first item in a numbered list; 1 when absent. */
  start?: number;
  items: ListItem[];
}

export interface ListItem extends SourceBlock {
  /** Usually a paragraph, then any nested lists or other blocks. */
  blocks: Block[];
  /** For `todo` lists. */
  checked?: boolean;
  /** Whether readers can put it, with all that is in it, somewhere else. */
  movable?: true;
}

export interface CodeBlock extends Captioned {
  type: 'code';
  /** Source text, with its own line breaks and indentation. */
  text: string;
  language?: string;
  editable?: true;
}

export interface ImageBlock extends Captioned {
  type: 'image';
  /** What the typesetter hands to its image loader: a URL, or any key the loader understands. */
  src: string;
  /** Pixel size, when the source states it. Otherwise the loader finds out. */
  width?: number;
  height?: number;
  alt?: string;
  /** Says that readers can delete it, and which picture they are deleting: another in its place has another. */
  removable?: string;
}

export interface TableBlock {
  type: 'table';
  /** Cells by row, then column. Short rows are padded with empty cells. */
  rows: Inline[][][];
  headerRow?: boolean;
  headerColumn?: boolean;
  caption?: Inline[];
  /** What each of the rows is from. Readers can add rows wherever this is given, and change and delete the editable. */
  rowSources?: { id: string; editable?: true }[];
}

export interface EquationBlock {
  type: 'equation';
  tex: string;
  /** The same in plain characters, for typesetters that do not read TeX; `tex` when absent. */
  text?: string;
}

export interface VerseLine {
  indent: number;
  inlines: Inline[];
}

export type InlineStyle =
  | 'italic'
  | 'bold'
  | 'smallcaps'
  | 'superscript'
  | 'code'
  | 'underline'
  | 'strikethrough'
  | 'highlight';

/** A run of text. `text` uses typographic quotes and dashes, with whitespace collapsed. */
export interface Inline {
  text: string;
  styles?: InlineStyle[];
  /** Forced line break after this run. */
  break?: boolean;
  /** Target of a link. */
  link?: string;
  /** TeX source of an inline equation, of which `text` is a readable form. */
  equation?: string;
  /**
   * `text` only stands for something of another kind, such as a mention. It can be kept or deleted as a whole. So can an
   * `equation`.
   */
  atom?: true;
  /** What an atom mentions, where that is known. Its `text` is only what a reader sees until the source has its own words. */
  mention?: Mention;
}

export type Mention =
  /**
   * `2026-02-24`, or `2026-02-24T16:30` with a time, after which may be seconds and an offset. Otherwise it is that of the
   * clocks in `timeZone`, an IANA name. `end` is of the same form.
   */
  | { type: 'date'; start: string; end?: string; timeZone?: string }
  /** Another page of the source, by its ID. The title is missing from `text` where not every reader may know it. */
  | { type: 'page'; id: string };
