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
}

export type SectionKind = 'dedication' | 'epigraph' | 'preface' | 'part' | 'chapter' | 'appendix';

export interface Section {
  id: string;
  kind: SectionKind;
  /** Ordinal as printed, e.g. "I", "XIV", "Book One". */
  label?: string;
  /** Descriptive title, when the section has one beyond its ordinal. */
  title?: string;
  blocks: Block[];
}

export type Block =
  | {
      type: 'paragraph';
      inlines: Inline[];
      /** Continues the thought before a quote or verse; no indent. */ continuation?: boolean;
    }
  | { type: 'heading'; level: 1 | 2 | 3; inlines: Inline[] }
  | { type: 'quote'; blocks: Block[]; variant?: 'letter' | 'extract' | 'inscription' }
  | { type: 'verse'; lines: VerseLine[] }
  | { type: 'attribution'; inlines: Inline[] }
  | { type: 'break'; /** Printed ornament, if any; otherwise blank space. */ ornament?: string }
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

export interface ListItem {
  /** Usually a paragraph, then any nested lists or other blocks. */
  blocks: Block[];
  /** For `todo` lists. */
  checked?: boolean;
}

export interface CodeBlock {
  type: 'code';
  /** Source text, with its own line breaks and indentation. */
  text: string;
  language?: string;
  caption?: Inline[];
}

export interface ImageBlock {
  type: 'image';
  /** What the typesetter hands to its image loader: a URL, or any key the loader understands. */
  src: string;
  /** Pixel size, when the source states it. Otherwise the loader finds out. */
  width?: number;
  height?: number;
  alt?: string;
  caption?: Inline[];
}

export interface TableBlock {
  type: 'table';
  /** Cells by row, then column. Short rows are padded with empty cells. */
  rows: Inline[][][];
  headerRow?: boolean;
  headerColumn?: boolean;
  caption?: Inline[];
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
}
