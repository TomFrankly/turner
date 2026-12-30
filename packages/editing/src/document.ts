import {
  type Block,
  type BlockKind,
  type Book,
  type CodeBlock,
  type Inline,
  isEditable,
  type ImageBlock,
  type ListBlock,
  type ListItem,
  NEW_ID,
  partId,
  type Section,
  type TableBlock,
  type TextKind,
  TITLE_ID,
} from '@turner/core';
import { RichText } from './rich-text.ts';

interface Placed {
  readonly id: string;
  /** Index of the section of the book that it is in. */
  readonly section: number;
  /** How many blocks it is inside of. What follows a list item, quote or callout and is deeper belongs to that. */
  readonly depth: number;
  /** Of a to-do. */
  readonly checked?: boolean;
  /** Of a numbered item that does not follow on from the one before. */
  readonly start?: number;
  /** Whether a list item can go into others and out of them. */
  readonly movable?: true;
  /** Given if it can be deleted as a whole: for a picture, what says which one it is. All other text can be. */
  readonly removable?: true | string;
}

/** What has words of its own, but is not a block that others can become or be joined to. */
export type PartKind = 'title' | 'code' | 'caption' | 'cell';

/** Where a cell is. Those of a table follow it in the order in which they are read. */
export interface Cell {
  readonly table: string;
  readonly row: string;
  readonly column: number;
}

/** A block whose words can be changed. */
export interface TextBlock extends Placed {
  readonly kind: BlockKind | PartKind;
  readonly text: RichText;
  /** Of a quote or callout: what else it has besides its text. */
  readonly shell?: Quote | Callout;
  /** Of code: what else it has besides its text and its caption. */
  readonly code?: CodeBlock;
  /** Of a caption: the picture or the code that it comes right after. */
  readonly owner?: string;
  readonly cell?: Cell;
}

/** What cannot be written in, and is only carried along. */
export interface SolidBlock extends Placed {
  readonly kind: 'solid';
  readonly block: Block;
  /** It is the text of a list item of this kind. */
  readonly item?: ListBlock['marker'];
  /** It is a row that cannot be changed, of the table with this id, and stands among the cells of the others. */
  readonly row?: string;
}

type Quote = Extract<Block, { type: 'quote' }>;
type Callout = Extract<Block, { type: 'callout' }>;

export type DocumentBlock = TextBlock | SolidBlock;

/** The text of a book as an editor sees it: one block after another. Never changes. */
export interface Document {
  readonly blocks: readonly DocumentBlock[];
  /** Everything about the book but its blocks. */
  readonly frame: Book;
}

/** Whether others can be inside of it. */
export const holdsOthers = (block: DocumentBlock): boolean =>
  block.kind === 'solid'
    ? block.item !== undefined
    : isListKind(block.kind) || block.kind === 'quote' || block.kind === 'callout';

/** Whether what is typed there stays there: no other block can be joined to it. */
export const isPart = ({ kind }: DocumentBlock): boolean =>
  kind === 'title' || kind === 'code' || kind === 'caption' || kind === 'cell';

/** Whether it belongs to the block before it, so that nothing can come between them. */
export const isBound = (block: DocumentBlock | undefined): boolean =>
  block?.kind === 'caption' ||
  block?.kind === 'cell' ||
  (block?.kind === 'solid' && block.row !== undefined);

/** Whether everything can be saved that a document can say, and not only texts. */
export const takesAll = ({ frame }: Document): boolean => frame.writing !== undefined;

export const isListKind = (kind: DocumentBlock['kind']): kind is ListBlock['marker'] =>
  kind === 'bullet' || kind === 'number' || kind === 'todo';

/** Begins the ids given here to blocks that came without one. No edit may name them. */
const UNNAMED = 'unnamed-';
export const isNamed = (id: string): boolean => !id.startsWith(UNNAMED);

/** Whether a book has any text that can be written in. */
export const isWritable = (book: Book): boolean =>
  documentOf(book).blocks.some((block) => block.kind !== 'solid');

export function documentOf(book: Book): Document {
  const blocks: DocumentBlock[] = [];
  const all = book.writing !== undefined;
  let section = 0;
  const title = book.writing?.title;
  if (title)
    blocks.push({ id: TITLE_ID, section, depth: 0, kind: 'title', text: RichText.of(title) });

  const caption = (block: CaptionedBlock, id: string, depth: number): void => {
    if (!all || !block.captionEditable) return;
    const text = RichText.of(block.caption ?? []);
    blocks.push({ id: partId(id, 'caption'), section, depth, kind: 'caption', text, owner: id });
  };
  const table = (block: TableBlock, id: string, depth: number): void =>
    block.rows.forEach((row, i) => {
      const { id: name, editable } = block.rowSources![i]!;
      const place = { section, depth };
      if (!editable) {
        const own: Block = { type: 'table', rows: [row] };
        blocks.push({ ...place, id: name, kind: 'solid', block: own, row: id });
        return;
      }
      row.forEach((words, column) =>
        blocks.push({
          ...place,
          id: partId(name, column),
          kind: 'cell',
          text: RichText.of(words),
          cell: { table: id, row: name, column },
        }),
      );
    });

  const add = (block: Block, depth: number): void => {
    const { id } = block;
    const place = { section, depth };
    if (block.type === 'list') {
      block.items.forEach((item, i) => {
        const [first, ...children] = item.blocks;
        const { id } = item;
        const { marker } = block;
        if (!id || !first) {
          const start = marker === 'number' && { start: (block.start ?? 1) + i };
          const alone = { ...block, ...start, items: [item] };
          blocks.push({ ...place, id: UNNAMED + blocks.length, kind: 'solid', block: alone });
          return;
        }
        const about = {
          ...place,
          id,
          ...(i === 0 && block.start !== undefined && { start: block.start }),
          ...(marker === 'todo' && { checked: item.checked ?? false }),
          ...(item.movable && { movable: item.movable }),
        };
        if (first.type === 'paragraph' && isEditable(first))
          blocks.push({ ...about, kind: marker, text: RichText.of(first.inlines) });
        else blocks.push({ ...about, kind: 'solid', item: marker, block: first });
        for (const child of children) add(child, depth + 1);
      });
      return;
    }
    if (id && (block.type === 'quote' || block.type === 'callout')) {
      const [first, ...children] = block.blocks;
      if (first?.type === 'paragraph' && isEditable(first)) {
        const shell = { ...block, blocks: [] };
        blocks.push({
          ...place,
          id,
          kind: block.type,
          text: RichText.of(first.inlines),
          shell,
          ...(all && block.type === 'callout' && { removable: true as const }),
        });
        for (const child of children) add(child, depth + 1);
        return;
      }
    } else if (id && isEditable(block)) {
      if (block.type === 'paragraph')
        blocks.push({ ...place, id, kind: 'paragraph', text: RichText.of(block.inlines) });
      if (block.type === 'heading')
        blocks.push({
          ...place,
          id,
          kind: `heading${block.level}`,
          text: RichText.of(block.inlines),
        });
      return;
    }
    if (all && id && block.type === 'code' && block.editable) {
      const { text, caption: _, ...code } = block;
      const words = RichText.plain(text);
      blocks.push({
        ...place,
        id,
        kind: 'code',
        text: words,
        code: { ...code, text: '' },
        removable: true,
      });
      caption(block, id, depth);
      return;
    }
    // The last piece of a text that became several has the id of the whole, which may have been seen already.
    const own = id && !blocks.some((other) => other.id === id) ? id : UNNAMED + blocks.length;
    const removable = block.type === 'image' ? block.removable : block.type === 'divider';
    const parts = own === id && all;
    blocks.push({
      ...place,
      id: own,
      kind: 'solid',
      block,
      ...(parts && removable && { removable }),
    });
    if (!parts) return;
    if (block.type === 'image') caption(block, own, depth);
    if (block.type === 'table' && block.rowSources?.length === block.rows.length)
      table(block, own, depth);
  };

  for (const { blocks: own } of book.sections) {
    for (const block of own) add(block, 0);
    section++;
  }
  return { blocks, frame: book };
}

/** The book again. */
export function bookOf({ blocks, frame }: Document): Book {
  const [first] = blocks;
  const title = first?.kind === 'title' ? first.text : null;
  let at = title ? 1 : 0;
  const gather = (section: number, depth: number): Block[] => {
    const gathered: Block[] = [];
    let list = null as ListBlock | null;
    while (blocks[at]?.section === section && blocks[at]!.depth >= depth) {
      const block = blocks[at++]!;
      const { id, kind } = block;
      const marker = kind === 'solid' ? block.item : isListKind(kind) ? kind : undefined;
      const own = contentOf(block);
      const next = blocks[at];
      if (next?.kind === 'caption') {
        at++;
        const captioned = own as CaptionedBlock;
        if (next.text.length) captioned.caption = next.text.toInlines();
        else delete captioned.caption;
      } else if (own.type === 'table' && isBound(next)) at = fillTable(own, blocks, at);
      if (marker) {
        const item: ListItem = { id, blocks: [own, ...gather(section, depth + 1)] };
        if (block.movable) item.movable = true;
        if (marker === 'todo') item.checked = block.checked ?? false;
        if (list?.marker === marker && block.start === undefined) list.items.push(item);
        else {
          list = { type: 'list', marker, items: [item] };
          if (block.start !== undefined) list.start = block.start;
          gathered.push(list);
        }
        continue;
      }
      list = null;
      if (kind === 'quote' || kind === 'callout') {
        const shell = block.shell ?? { type: kind, blocks: [] };
        gathered.push({ ...shell, id, blocks: [own, ...gather(section, depth + 1)] });
      } else gathered.push(own);
    }
    return gathered;
  };
  const { sections: before } = frame;
  // A book without any gets one with the first text.
  const all = before.length || blocks.length <= at ? before : [EMPTY];
  const sections = all.map((section, i) => ({ ...section, blocks: gather(i, 0) }));
  if (!title) return { ...frame, sections };
  const inlines = title.toInlines();
  const { meta, writing } = frame;
  if (inlines === writing?.title) return { ...frame, sections };
  return {
    ...frame,
    meta: { ...meta, title: title.text.trim() },
    writing: { ...writing, title: inlines },
    sections,
  };
}

/** With the title that it had `before`, should that have been wiped out: a note goes by its title everywhere. */
export function withTitle(document: Document, before: Document): Document {
  const [title, ...others] = document.blocks;
  const [former] = before.blocks;
  if (title?.kind !== 'title' || former?.kind !== 'title') return document;
  if (title.text.text.trim() || !former.text.text.trim()) return document;
  return { ...document, blocks: [{ ...title, text: former.text }, ...others] };
}

const EMPTY: Section = { id: 'section-1', kind: 'chapter', blocks: [] };

type CaptionedBlock = CodeBlock | ImageBlock;

/** Puts the rows that begin at `from` into a table. @returns where they end */
function fillTable(table: TableBlock, blocks: readonly DocumentBlock[], from: number): number {
  const rows: Inline[][][] = [];
  const rowSources: NonNullable<TableBlock['rowSources']> = [];
  let at = from;
  for (let block = blocks[at]; block; block = blocks[++at]) {
    if (block.kind === 'solid' && block.row !== undefined) {
      rows.push((block.block as TableBlock).rows[0]!);
      rowSources.push({ id: block.id });
    } else if (block.kind === 'cell') {
      const { row } = block.cell!;
      if (rowSources.at(-1)?.id !== row) {
        rows.push([]);
        rowSources.push({ id: row, editable: true });
      }
      rows.at(-1)!.push(block.text.toInlines());
    } else break;
  }
  Object.assign(table, { rows, rowSources });
  return at;
}

/** One that can be changed. */
function contentOf(block: DocumentBlock): Block {
  if (block.kind === 'solid') return { ...block.block };
  const { id, kind } = block;
  if (kind === 'code') return { ...(block.code ?? NEW_CODE), id, text: block.text.text };
  const inlines = block.text.toInlines();
  if (kind === 'heading1' || kind === 'heading2' || kind === 'heading3') {
    const level = Number(kind.slice(-1)) as 1 | 2 | 3;
    return { type: 'heading', level, inlines, id, editable: true };
  }
  return { type: 'paragraph', inlines, id, editable: true };
}

const NEW_CODE: CodeBlock = { type: 'code', text: '', editable: true, captionEditable: true };

/** A block for code, and the place for its caption. */
export function codeWith(
  text: RichText,
  place: { section: number; depth: number },
): readonly [TextBlock, TextBlock] {
  const id = temporaryId();
  const { section, depth } = place;
  return [
    { id, section, depth, kind: 'code', text, removable: true },
    {
      id: partId(id, 'caption'),
      section,
      depth,
      kind: 'caption',
      text: RichText.empty,
      owner: id,
    },
  ];
}

let count = 0;
const session = Math.random().toString(36).slice(2, 8);

/** An id for a block that the source of the book does not have yet. */
export const temporaryId = (): string => `${NEW_ID}${session}-${++count}`;
