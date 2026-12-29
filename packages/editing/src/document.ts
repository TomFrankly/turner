import {
  type Block,
  type Book,
  isEditable,
  type ListBlock,
  type ListItem,
  NEW_ID,
  type TextKind,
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
}

/** A block whose words can be changed. */
export interface TextBlock extends Placed {
  readonly kind: TextKind | 'callout';
  readonly text: RichText;
  /** Of a quote or callout: what else it has besides its text. */
  readonly shell?: Quote | Callout;
}

/** What cannot be written in, and is only carried along. */
export interface SolidBlock extends Placed {
  readonly kind: 'solid';
  readonly block: Block;
  /** It is the text of a list item of this kind. */
  readonly item?: ListBlock['marker'];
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
  block.kind === 'solid' ? block.item !== undefined : !/^(paragraph|heading)/.test(block.kind);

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
  let section = 0;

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
        blocks.push({ ...place, id, kind: block.type, text: RichText.of(first.inlines), shell });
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
    // The last piece of a text that became several has the id of the whole, which may have been seen already.
    const own = id && !blocks.some((other) => other.id === id) ? id : UNNAMED + blocks.length;
    blocks.push({ ...place, id: own, kind: 'solid', block });
  };

  for (const { blocks: own } of book.sections) {
    for (const block of own) add(block, 0);
    section++;
  }
  return { blocks, frame: book };
}

/** The book again. */
export function bookOf({ blocks, frame }: Document): Book {
  let at = 0;
  const gather = (section: number, depth: number): Block[] => {
    const gathered: Block[] = [];
    let list = null as ListBlock | null;
    while (blocks[at]?.section === section && blocks[at]!.depth >= depth) {
      const block = blocks[at++]!;
      const { id, kind } = block;
      const marker = kind === 'solid' ? block.item : isListKind(kind) ? kind : undefined;
      const own = contentOf(block);
      if (marker) {
        const item: ListItem = { id, blocks: [own, ...gather(section, depth + 1)] };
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
        const shell = block.shell ?? { type: 'quote', blocks: [] };
        gathered.push({ ...shell, id, blocks: [own, ...gather(section, depth + 1)] });
      } else gathered.push(own);
    }
    return gathered;
  };
  const sections = frame.sections.map((section, i) => ({ ...section, blocks: gather(i, 0) }));
  return { ...frame, sections };
}

function contentOf(block: DocumentBlock): Block {
  if (block.kind === 'solid') return block.block;
  const { id, kind } = block;
  const inlines = block.text.toInlines();
  if (kind === 'heading1' || kind === 'heading2' || kind === 'heading3') {
    const level = Number(kind.slice(-1)) as 1 | 2 | 3;
    return { type: 'heading', level, inlines, id, editable: true };
  }
  return { type: 'paragraph', inlines, id, editable: true };
}

let count = 0;
const session = Math.random().toString(36).slice(2, 8);

/** An id for a block that the source of the book does not have yet. */
export const temporaryId = (): string => `${NEW_ID}${session}-${++count}`;
