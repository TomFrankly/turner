/**
 * The part of `@turner/core`'s book model that pages of notes use. Restated because Notion installs the Worker on its
 * own, without the repository's packages; a test checks that the two agree.
 */

export interface Book {
  meta: { title: string; author: string; language: string };
  sections: Section[];
}

export interface Section {
  id: string;
  kind: 'chapter';
  title?: string;
  blocks: Block[];
}

export type Block =
  | { type: 'paragraph'; inlines: Inline[]; continuation?: boolean }
  | { type: 'heading'; level: 1 | 2 | 3; inlines: Inline[] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'callout'; blocks: Block[]; icon?: string }
  | { type: 'code'; text: string; language?: string; caption?: Inline[] }
  | { type: 'equation'; tex: string }
  | { type: 'table'; rows: Inline[][][]; headerRow?: boolean; headerColumn?: boolean }
  | { type: 'divider' }
  | ListBlock;

export interface ListBlock {
  type: 'list';
  marker: 'bullet' | 'number' | 'todo';
  start?: number;
  items: { blocks: Block[]; checked?: boolean }[];
}

export interface Inline {
  text: string;
  styles?: ('italic' | 'bold' | 'code' | 'underline' | 'strikethrough')[];
  break?: boolean;
  link?: string;
  equation?: string;
}
