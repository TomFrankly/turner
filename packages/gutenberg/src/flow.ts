import type { Block, Inline } from '@octavo/core';

/** A source document flattened to headings and blocks, before it is known what the headings mean. */
export type Flow =
  | {
      type: 'heading';
      /** 1 is the most prominent. */
      level: number;
      inlines: Inline[];
      /** Anchor names on or just before the heading, for matching with the contents list. */
      anchors: string[];
    }
  | { type: 'block'; block: Block }
  /** An entry or table of links to other parts of the document. */
  | { type: 'contents'; text: string }
  /** Blank space or a rule: a scene break in some places and mere decoration in others. */
  | { type: 'gap'; rule: boolean };

export type DropReason =
  | 'boilerplate'
  | 'title page'
  | 'contents'
  | 'transcriber note'
  | 'page number'
  | 'illustration'
  | 'publisher matter';

/** Told about every piece of source text which is left out of the book. */
export type DropListener = (reason: DropReason, text: string) => void;

export interface Source {
  flows: Flow[];
  /** Contents-list wording by anchor name; preserves the case of titles printed in capitals. */
  contentsTitles: Map<string, string>;
}
