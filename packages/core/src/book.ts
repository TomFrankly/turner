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
  source?: { name: string; id?: string; url?: string };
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
  | { type: 'break'; /** Printed ornament, if any; otherwise blank space. */ ornament?: string };

export interface VerseLine {
  indent: number;
  inlines: Inline[];
}

export type InlineStyle = 'italic' | 'bold' | 'smallcaps' | 'superscript';

/** A run of text. `text` uses typographic quotes and dashes, with whitespace collapsed. */
export interface Inline {
  text: string;
  styles?: InlineStyle[];
  /** Forced line break after this run. */
  break?: boolean;
}
