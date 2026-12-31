import { type BlockKind, NEW_ID, partId } from '@turner/core';
import type { TextPosition } from '@turner/typeset/carets';
import {
  type Cell,
  codeWith,
  type Document,
  type DocumentBlock,
  holdsOthers,
  isBound,
  isListKind,
  isNamed,
  isPart,
  takesAll,
  type TextBlock,
  temporaryId,
} from './document.ts';
import { type Marks, RichText, step } from './rich-text.ts';

export interface Selection {
  /** Where it was begun. */
  readonly anchor: TextPosition;
  /** Where the caret is. */
  readonly focus: TextPosition;
}

/** A document with a caret in it. Every operation gives a new one, or the same if there was nothing to do. */
export interface Draft {
  readonly document: Document;
  readonly selection: Selection;
  /** Blocks went deeper or came out, or a row was put in or taken out, which happens in no other way than by intent. */
  readonly rearranged?: true;
}

/** A block to be put in, not yet placed. */
export interface Piece {
  readonly kind: BlockKind | 'code';
  readonly text: RichText;
  readonly checked?: boolean;
  /** How many of the others it is inside of. */
  readonly depth?: number;
}

export type Unit = 'character' | 'word' | 'block';

export const caret = (block: string, offset: number): Selection => {
  const at = { block, offset };
  return { anchor: at, focus: at };
};

export const isCollapsed = ({ anchor, focus }: Selection): boolean =>
  anchor.block === focus.block && anchor.offset === focus.offset;

export const indexOf = ({ blocks }: Document, id: string): number =>
  blocks.findIndex((block) => block.id === id);

export function textBlock({ blocks }: Document, id: string): TextBlock | null {
  const block = blocks.find((other) => other.id === id);
  return block && block.kind !== 'solid' ? block : null;
}

/** The nearest block with text to write in, from `index` on in this direction. */
export function textFrom({ blocks }: Document, index: number, direction: -1 | 1): TextBlock | null {
  for (let i = index; blocks[i]; i += direction) {
    const block = blocks[i]!;
    if (block.kind !== 'solid') return block;
  }
  return null;
}

/** The very beginning or end of the text. */
export function extreme(document: Document, direction: -1 | 1): TextPosition | null {
  const last = document.blocks.length - 1;
  const block = textFrom(document, direction < 0 ? 0 : last, direction < 0 ? 1 : -1);
  return block && { block: block.id, offset: direction < 0 ? 0 : block.text.length };
}

/** The ends of the selection in the order of the text. */
export function ordered({ document, selection }: Draft): { from: TextPosition; to: TextPosition } {
  const { anchor, focus } = selection;
  const ahead =
    anchor.block === focus.block
      ? focus.offset - anchor.offset
      : indexOf(document, focus.block) - indexOf(document, anchor.block);
  return ahead < 0 ? { from: focus, to: anchor } : { from: anchor, to: focus };
}

/** One character, word or block on or back, over the edges of blocks. */
export function moved(
  document: Document,
  from: TextPosition,
  direction: -1 | 1,
  unit: Unit,
): TextPosition {
  const block = textBlock(document, from.block);
  if (!block) return from;
  const edge = direction < 0 ? 0 : block.text.length;
  if (from.offset !== edge) {
    const offset = unit === 'block' ? edge : step(block.text, from.offset, direction, unit);
    return { block: block.id, offset };
  }
  const next = textFrom(document, indexOf(document, block.id) + direction, direction);
  if (!next) return from;
  const toItsEnd = direction < 0 !== (unit === 'block');
  return { block: next.id, offset: toItsEnd ? next.text.length : 0 };
}

const withBlocks = (document: Document, blocks: readonly DocumentBlock[]): Document => ({
  ...document,
  blocks,
});

const withBlock = (document: Document, changed: DocumentBlock): Document =>
  withBlocks(
    document,
    document.blocks.map((block) => (block.id === changed.id ? changed : block)),
  );

export const isInside = (block: DocumentBlock | undefined, outer: DocumentBlock): boolean =>
  block !== undefined && block.section === outer.section && block.depth > outer.depth;

const hasOthersInside = ({ blocks }: Document, index: number): boolean =>
  isInside(blocks[index + 1], blocks[index]!);

/** Whether it stays when what is around it is deleted, as no edit could take it away or bring it back. */
export const isFixed = ({ kind, removable }: DocumentBlock): boolean =>
  removable === undefined && (kind === 'solid' || kind === 'callout' || PARTS.test(kind));
const PARTS = /^(title|caption|cell)$/;

/** Removing what is between two line breaks must not leave an empty line: that is where a block ends. */
function cut(text: RichText, from: number, to: number): RichText {
  const rest = text.replace(from, to);
  const emptied = rest.text[from - 1] === '\n' && rest.text[from] === '\n';
  return emptied ? rest.replace(from, from + 1) : rest;
}

const isOwner = (block: DocumentBlock, next: DocumentBlock | undefined): boolean =>
  next?.kind === 'caption' && next.owner === block.id;

/** The place after a block and the caption or the cells that belong to it. */
function afterParts({ blocks }: Document, index: number): number {
  let end = index + 1;
  while (isBound(blocks[end])) end++;
  return end;
}

/** Takes out what is selected. */
export function removeSelected(draft: Draft): Draft {
  if (isCollapsed(draft.selection)) return draft;
  const { document } = draft;
  const { blocks } = document;
  const { from, to } = ordered(draft);
  const first = textBlock(document, from.block)!;
  const last = textBlock(document, to.block)!;
  const selection = caret(from.block, from.offset);
  if (first === last) {
    const text =
      first.kind === 'code'
        ? first.text.replace(from.offset, to.offset)
        : cut(first.text, from.offset, to.offset);
    return { document: withBlock(document, { ...first, text }), selection };
  }

  const [begin, finish] = [indexOf(document, first.id), indexOf(document, last.id)];
  // From the end backwards, as whatever still has something inside has to stay, if only without its words.
  const remaining = (withLast: boolean): DocumentBlock[] => {
    const kept: DocumentBlock[] = [];
    let next = blocks[finish + 1];
    for (let i = finish; i > begin; i--) {
      const block = blocks[i]!;
      const isLast = i === finish && withLast;
      const stays =
        block.kind === 'caption'
          ? isLast || i - 1 === begin || isFixed(blocks[i - 1]!)
          : isLast || isFixed(block) || isInside(next, block) || isOwner(block, next);
      if (!stays) continue;
      const text = block === last ? last.text.slice(to.offset) : RichText.empty;
      kept.unshift(block.kind === 'solid' ? block : { ...block, text });
      next = block;
    }
    return kept;
  };
  let kept = remaining(first.section !== last.section || isPart(first) || isPart(last));
  // The text of the last cannot pass by what stays before it.
  if (kept.length > 0 && kept.at(-1)!.id !== last.id) kept = remaining(true);
  const head = first.text.slice(0, from.offset);
  const text = kept.length
    ? head
    : cut(head.concat(last.text.slice(to.offset)), head.length, head.length);
  return {
    document: withBlocks(
      document,
      blocks.toSpliced(begin, finish - begin + 1, { ...first, text }, ...kept),
    ),
    selection,
  };
}

/** Types within a paragraph. Text without marks of its own takes on those around it. */
export function insertText(draft: Draft, words: string | RichText): Draft {
  if (!words.length) return draft;
  const { from } = ordered(draft);
  const text = typeof words === 'string' ? RichText.plain(words, marksFor(draft)) : words;
  const { document } = removeSelected(draft);
  const block = textBlock(document, from.block)!;
  const { offset } = from;
  return {
    document: withBlock(document, { ...block, text: block.text.replace(offset, offset, text) }),
    selection: caret(block.id, offset + text.length),
  };
}

function marksFor(draft: Draft): Marks {
  const { from } = ordered(draft);
  const { text } = textBlock(draft.document, from.block)!;
  return text.marksAt(isCollapsed(draft.selection) ? from.offset : from.offset + 1);
}

/** Makes blocks of pieces, to go after the one at `index`. If that has others inside, they go first among those. */
function placedAfter(document: Document, index: number, pieces: readonly Piece[]): TextBlock[] {
  const { section, depth } = document.blocks[index]!;
  const inside = hasOthersInside(document, index) ? 1 : 0;
  return pieces.flatMap(({ depth: within = 0, kind, ...piece }): readonly TextBlock[] => {
    const place = { section, depth: depth + inside + within };
    if (kind === 'code') return codeWith(piece.text, place);
    const removable = kind === 'callout' && { removable: true as const };
    return [{ ...piece, ...removable, ...place, kind, id: temporaryId() }];
  });
}

/** A paragraph after a part and whatever belongs to it. */
function goOnAfter(document: Document, part: DocumentBlock, text = RichText.empty): Draft {
  const at = afterParts(document, indexOf(document, part.id));
  const { section, depth } = part;
  const id = temporaryId();
  const after: TextBlock = { id, section, depth, kind: 'paragraph', text };
  return {
    document: withBlocks(document, document.blocks.toSpliced(at, 0, after)),
    selection: caret(id, 0),
  };
}

/** What Enter does in the title, code, a caption or a cell. */
function leavePart(draft: Draft, block: TextBlock): Draft {
  const { document, selection } = draft;
  const { offset } = selection.focus;
  const { text } = block;
  if (block.kind === 'caption') return goOnAfter(document, block);
  if (block.kind === 'cell') return toCellBelow(draft, block.cell!);
  if (block.kind === 'title') {
    const first = document.blocks[1];
    // At its end it leads to the text there is.
    if (offset === text.length && first && first.kind !== 'solid' && !isPart(first))
      return { document, selection: caret(first.id, 0) };
    const kept = withBlock(document, { ...block, text: text.slice(0, offset) });
    return goOnAfter(kept, block, text.slice(offset));
  }
  // A second empty line at the end is taken for the end of the code.
  const end = /(^|\n)\n$/.exec(text.text);
  if (offset < text.length || !end) return insertText(draft, '\n');
  const kept = withBlock(document, { ...block, text: text.slice(0, end.index) });
  return goOnAfter(kept, block);
}

/** Goes on with an empty paragraph below everything else; null if there is one already. */
export function goOnBelow({ document }: Draft): Draft | null {
  const { blocks } = document;
  const last = blocks.at(-1);
  const outermost = blocks.findLast(({ depth }) => depth === 0);
  if (!last || !outermost || !isNamed(outermost.id)) return null;
  if (last.kind === 'paragraph' && !last.text.length && last.depth === 0) return null;
  const id = temporaryId();
  const { section } = last;
  const below: TextBlock = { id, section, depth: 0, kind: 'paragraph', text: RichText.empty };
  return { document: withBlocks(document, [...blocks, below]), selection: caret(id, 0) };
}

/** Ticks a to-do, or goes on below code, a table or a picture. */
export function goOn(draft: Draft): Draft {
  const { document, selection } = draft;
  const block = textBlock(document, selection.focus.block)!;
  return isPart(block) ? goOnAfter(document, block) : toggleTodo(draft, block.id);
}

/** Ends the paragraph at the caret. */
export function splitBlock(selected: Draft): Draft {
  const removed = removeSelected(selected);
  const { document, selection } = removed;
  const { offset } = selection.focus;
  const block = textBlock(document, selection.focus.block)!;
  if (isPart(block)) return leavePart(removed, block);
  const index = indexOf(document, block.id);
  const { blocks } = document;
  if (!block.text.length && holdsOthers(block)) {
    const plain = withKind(document, block, 'paragraph');
    if (plain !== document) return { document: plain, selection };
  }
  // At the start the text stays the block it was, and an empty one goes before it.
  if (offset === 0 && block.text.length) {
    const kind = isListKind(block.kind) ? block.kind : 'paragraph';
    const { section, depth, start, ...rest } = block;
    const before: TextBlock = {
      id: temporaryId(),
      kind,
      section,
      depth,
      text: RichText.empty,
      ...(kind === 'todo' && { checked: false }),
      ...(start !== undefined && { start }),
    };
    return {
      document: withBlocks(
        document,
        blocks.toSpliced(index, 1, before, { ...rest, section, depth }),
      ),
      selection: caret(block.id, 0),
    };
  }
  const kind = isListKind(block.kind) ? block.kind : 'paragraph';
  const [after] = placedAfter(document, index, [
    { kind, text: block.text.slice(offset), ...(kind === 'todo' && { checked: false }) },
  ]);
  const before = { ...block, text: block.text.slice(0, offset) };
  return {
    document: withBlocks(document, blocks.toSpliced(index, 1, before, after!)),
    selection: caret(after!.id, 0),
  };
}

/** Ends the line within the paragraph. A second time in a row ends the paragraph. */
export function breakLine(selected: Draft): Draft {
  const draft = removeSelected(selected);
  const { block: id, offset } = draft.selection.focus;
  const block = textBlock(draft.document, id)!;
  if (block.kind === 'title') return splitBlock(draft);
  if (block.kind === 'code') return insertText(draft, '\n');
  const { text } = block.text;
  const [before, after] = [text[offset - 1] === '\n', text[offset] === '\n'];
  if (!before && !after) return insertText(draft, '\n');
  // An empty line cannot be saved, and there is no block to end.
  if (block.kind === 'cell') return draft;
  const lineBreak = before ? offset - 1 : offset;
  return splitBlock({
    ...draft,
    selection: {
      anchor: { block: id, offset: lineBreak },
      focus: { block: id, offset: lineBreak + 1 },
    },
  });
}

/** Backspace and Delete, by a character, a word, or to the edge of the block. */
export function remove(draft: Draft, direction: -1 | 1, unit: Unit): Draft {
  if (!isCollapsed(draft.selection)) return removeSelected(draft);
  const { document, selection } = draft;
  const { focus } = selection;
  const block = textBlock(document, focus.block)!;
  const edge = direction < 0 ? 0 : block.text.length;
  if (focus.offset !== edge) {
    const to = moved(document, focus, direction, unit);
    return removeSelected({ document, selection: { anchor: focus, focus: to } });
  }
  if (isPart(block)) return removeFromPart(draft, block, direction);
  if (direction < 0 && block.kind !== 'paragraph') {
    const plain = withKind(document, block, 'paragraph');
    if (plain !== document) return { document: plain, selection };
  }
  const index = indexOf(document, block.id);
  return direction < 0 ? join(draft, index - 1) : join(draft, index);
}

/** Backspace at the beginning, or Delete at the end, of what stays by itself. */
function removeFromPart(draft: Draft, part: TextBlock, direction: -1 | 1): Draft {
  const { document, selection } = draft;
  if (direction > 0) return draft;
  if (part.kind === 'code' && !part.text.length) return toggleKind(draft, 'code');
  if (part.kind === 'caption' && !part.text.length) {
    const at = indexOf(document, part.id) - 1;
    return isFixed(document.blocks[at]!) ? draft : withoutBlocks(draft, at, at + 2);
  }
  if (part.kind !== 'cell' || part.cell!.column > 0) return draft;
  const own = rowOf(document, part.cell!);
  if (own.some((cell) => cell.text.length)) return draft;
  const before = moved(document, selection.focus, -1, 'character');
  const removed = removeRow(draft);
  if (removed === draft || before.block === part.id) return removed;
  return { ...removed, selection: { anchor: before, focus: before } };
}

/** Takes out blocks, and brings the caret to the text before them, or after. */
function withoutBlocks(draft: Draft, from: number, to: number): Draft {
  const { document } = draft;
  const rest = withBlocks(document, document.blocks.toSpliced(from, to - from));
  const before = textFrom(rest, from - 1, -1);
  if (before) return { document: rest, selection: caret(before.id, before.text.length) };
  const after = textFrom(rest, from, 1);
  return after ? { document: rest, selection: caret(after.id, 0) } : draft;
}

/** Joins the block at `above` with the next, or if that cannot be, brings the caret over the edge between them. */
function join(draft: Draft, above: number): Draft {
  const { document, selection } = draft;
  const { blocks } = document;
  const [upper, lower] = [blocks[above], blocks[above + 1]];
  if (!upper || !lower) return draft;
  const without = (index: number) => withBlocks(document, blocks.toSpliced(index, 1));
  const { block: here } = selection.focus;
  if (upper.kind === 'solid' || lower.kind === 'solid' || isPart(upper) || isPart(lower)) {
    // An empty paragraph beside a picture can go. The picture stays.
    const own = here === lower.id ? above + 1 : above;
    const { block, offset } = moved(document, selection.focus, own > above ? -1 : 1, 'character');
    const empty = !textBlock(document, here)!.text.length && !isFixed(blocks[own]!);
    const goes = empty && block !== here && !hasOthersInside(document, own);
    const other = own > above ? above : above + 1;
    const beside = blocks[other]!;
    // A rule, or a picture without a place for a caption.
    if (!goes && beside.kind === 'solid' && !isFixed(beside) && !isBound(blocks[other + 1]))
      return { document: without(other), selection };
    return { document: goes ? without(own) : document, selection: caret(block, offset) };
  }
  const seam = caret(upper.id, upper.text.length);
  if (upper.section !== lower.section) return { document, selection: seam };
  const goes = (index: number) => !isFixed(blocks[index]!) && !hasOthersInside(document, index);
  if (!upper.text.length && lower.text.length && goes(above))
    return { document: without(above), selection: caret(lower.id, 0) };
  if (!goes(above + 1)) return { document, selection: seam };
  const text = cut(upper.text.concat(lower.text), upper.text.length, upper.text.length);
  return {
    document: withBlocks(document, blocks.toSpliced(above, 2, { ...upper, text })),
    selection: seam,
  };
}

/** The document with a block turned into another kind; the same if it cannot be, as with others inside. */
function withKind(document: Document, block: TextBlock, kind: BlockKind): Document {
  if (block.kind === kind || isFixed(block) || isPart(block)) return document;
  if (kind === 'callout' && !takesAll(document)) return document;
  const { id, section, depth, text, movable } = block;
  if (hasOthersInside(document, indexOf(document, id))) return document;
  return withBlock(document, {
    id,
    kind,
    section,
    depth,
    text,
    ...(kind === 'todo' && { checked: false }),
    ...(kind === 'callout' && { removable: true }),
    ...(movable && isListKind(kind) && { movable }),
  });
}

function selectedBlocks(draft: Draft): TextBlock[] {
  const { from, to } = ordered(draft);
  const { document } = draft;
  return document.blocks
    .slice(indexOf(document, from.block), indexOf(document, to.block) + 1)
    .filter((block) => block.kind !== 'solid');
}

/** Turns all blocks touched by the selection into one kind, or back into paragraphs if they are that already. */
export function toggleKind(draft: Draft, kind: BlockKind | 'code'): Draft {
  const touched = selectedBlocks(draft).filter((block) => !isFixed(block) || !isPart(block));
  if (!touched.length) return draft;
  const to = touched.every((block) => block.kind === kind) ? 'paragraph' : kind;
  if (to === 'code') return toCode(draft, touched);
  let changed = draft;
  for (const block of touched) {
    if (block.kind === 'code') changed = fromCode(changed, block, to);
    else changed = { ...changed, document: withKind(changed.document, block, to) };
  }
  return changed.document === draft.document ? draft : changed;
}

/** Makes one block of code of blocks that follow each other. No edit turns a text into code, so it is a new one. */
function toCode(draft: Draft, touched: readonly TextBlock[]): Draft {
  const { document, selection } = draft;
  const [first, last] = [touched[0]!, touched.at(-1)!];
  const [begin, end] = [indexOf(document, first.id), indexOf(document, last.id) + 1];
  const { section, depth } = first;
  const fits = document.blocks
    .slice(begin, end)
    .every(
      (block) =>
        block.section === section &&
        block.depth === depth &&
        !isPart(block) &&
        !isFixed(block) &&
        block.kind !== 'solid',
    );
  if (!takesAll(document) || !fits || hasOthersInside(document, end - 1)) return draft;
  const starts = new Map<string, number>();
  let words = '';
  for (const { id, text } of touched) {
    if (starts.size) words += '\n';
    starts.set(id, words.length);
    words += text.text;
  }
  const made = codeWith(RichText.plain(words), { section, depth });
  const placeOf = ({ block, offset }: TextPosition): TextPosition => ({
    block: made[0].id,
    offset: starts.get(block)! + offset,
  });
  const { anchor, focus } = selection;
  return {
    document: withBlocks(document, document.blocks.toSpliced(begin, end - begin, ...made)),
    selection: { anchor: placeOf(anchor), focus: placeOf(focus) },
  };
}

function fromCode({ document, selection }: Draft, code: TextBlock, kind: BlockKind): Draft {
  const at = indexOf(document, code.id);
  const caption = document.blocks[at + 1];
  const { section, depth } = code;
  const own = temporaryId();
  let text = code.text;
  for (let i = text.text.indexOf('\n\n'); i >= 0; i = text.text.indexOf('\n\n'))
    text = text.replace(i, i + 1);
  const made: TextBlock[] = [
    {
      ...{ id: own, section, depth, kind, text },
      ...(kind === 'todo' && { checked: false }),
      ...(kind === 'callout' && { removable: true as const }),
    },
  ];
  const isCaptioned = caption && isOwner(code, caption);
  if (isCaptioned && caption.kind === 'caption' && caption.text.length)
    made.push({ id: temporaryId(), section, depth, kind: 'paragraph', text: caption.text });
  const placeOf = (place: TextPosition): TextPosition =>
    place.block === code.id
      ? { block: own, offset: Math.min(place.offset, text.length) }
      : isCaptioned && place.block === caption.id
        ? { block: made.at(-1)!.id, offset: made.length > 1 ? place.offset : text.length }
        : place;
  return {
    document: withBlocks(document, document.blocks.toSpliced(at, isCaptioned ? 2 : 1, ...made)),
    selection: { anchor: placeOf(selection.anchor), focus: placeOf(selection.focus) },
  };
}

/** Puts a rule before an empty line, or after the block with the caret. */
export function insertDivider(selected: Draft): Draft {
  const draft = removeSelected(selected);
  const { document, selection } = draft;
  const block = textBlock(document, selection.focus.block)!;
  if (!takesAll(document) || isPart(block)) return draft;
  const { section, depth } = block;
  const id = temporaryId();
  const rule: DocumentBlock = {
    ...{ id, section, depth, kind: 'solid', block: { type: 'divider', id } },
    removable: true,
  };
  const at = indexOf(document, block.id);
  if (!block.text.length && !isFixed(block))
    return { document: withBlocks(document, document.blocks.toSpliced(at, 0, rule)), selection };
  let end = at + 1;
  while (isInside(document.blocks[end], block)) end++;
  const next = temporaryId();
  const after: TextBlock = {
    ...{ id: next, section, depth, kind: 'paragraph', text: RichText.empty },
  };
  return {
    document: withBlocks(document, document.blocks.toSpliced(end, 0, rule, after)),
    selection: caret(next, 0),
  };
}

// Tables.

const rowOf = ({ blocks }: Document, { row }: Cell): TextBlock[] =>
  blocks.filter((block) => block.kind !== 'solid' && block.cell?.row === row) as TextBlock[];

const cellWithCaret = ({ document, selection }: Draft): Cell | undefined =>
  textBlock(document, selection.focus.block)?.cell;

const atEnd = (block: TextBlock): Selection => caret(block.id, block.text.length);

/** Adds an empty row above or below the one with the caret, and goes there. */
export function addRow(draft: Draft, below: boolean, column?: number): Draft {
  const { document } = draft;
  const cell = cellWithCaret(draft);
  if (!cell) return draft;
  const own = rowOf(document, cell);
  const { section, depth } = own[0]!;
  const row = temporaryId();
  const made = own.map((_, i): TextBlock => ({
    ...{ id: partId(row, i), section, depth, kind: 'cell', text: RichText.empty },
    cell: { table: cell.table, row, column: i },
  }));
  const at = indexOf(document, own[0]!.id) + (below ? own.length : 0);
  return {
    document: withBlocks(document, document.blocks.toSpliced(at, 0, ...made)),
    selection: caret(made[Math.min(column ?? cell.column, made.length - 1)]!.id, 0),
    rearranged: true,
  };
}

/** Takes out the row with the caret, unless it is the only one. */
export function removeRow(draft: Draft): Draft {
  const { document } = draft;
  const { blocks } = document;
  const cell = cellWithCaret(draft);
  if (!cell) return draft;
  const own = rowOf(document, cell);
  const at = indexOf(document, own[0]!.id);
  const isRow = (block: DocumentBlock | undefined) =>
    block?.kind === 'cell' || (block?.kind === 'solid' && block.row !== undefined);
  if (!isRow(blocks[at - 1]) && !isRow(blocks[at + own.length])) return draft;
  const rest = withBlocks(document, blocks.toSpliced(at, own.length));
  const isNext = isRow(rest.blocks[at]);
  const near = isNext ? at + cell.column : at - own.length + cell.column;
  const next = rest.blocks[near];
  const to =
    next && next.kind === 'cell' ? next : (textFrom(rest, at, -1) ?? textFrom(rest, at, 1));
  return to ? { document: rest, selection: atEnd(to), rearranged: true } : draft;
}

function toCellBelow(draft: Draft, { table, row, column }: Cell): Draft {
  const { document } = draft;
  const below = document.blocks
    .slice(indexOf(document, partId(row, column)) + 1)
    .find((block) => block.kind === 'cell' && block.cell!.table === table && sameColumn(block));
  function sameColumn(block: DocumentBlock): boolean {
    return block.kind === 'cell' && block.cell!.column === column;
  }
  return below ? { document, selection: atEnd(below as TextBlock) } : addRow(draft, true);
}

// Tab.

/** Whether Tab does something there, rather than lead on to what is after the text. */
export function takesTab({ document, selection }: Draft): boolean {
  const { kind } = textBlock(document, selection.focus.block)!;
  return takesAll(document) && (kind === 'cell' || kind === 'code' || isListKind(kind));
}

/** Goes to the next cell, moves lines of code, or puts items into the one before them; with -1 the other way. */
export function tab(draft: Draft, direction: -1 | 1): Draft {
  const { document, selection } = draft;
  const { focus } = selection;
  const block = textBlock(document, focus.block)!;
  if (block.kind === 'code') return indentCode(draft, block, direction);
  if (block.kind !== 'cell') return indent(draft, direction);
  const next = textFrom(document, indexOf(document, block.id) + direction, direction);
  if (next?.cell?.table === block.cell!.table) return { document, selection: atEnd(next) };
  return direction > 0 ? addRow(draft, true, 0) : draft;
}

const STEP = '  ';

function indentCode(draft: Draft, block: TextBlock, direction: -1 | 1): Draft {
  const { from, to } = ordered(draft);
  if (from.block !== to.block) return draft;
  if (direction > 0 && from.offset === to.offset) return insertText(draft, STEP);
  const { document, selection } = draft;
  let text = block.text;
  let [anchor, focus] = [selection.anchor.offset, selection.focus.offset];
  const lineStart = (at: number): number => text.text.slice(0, at).lastIndexOf('\n') + 1;
  const first = lineStart(from.offset);
  let line = lineStart(Math.max(from.offset, to.offset - 1));
  for (; line >= first; line = line > first ? lineStart(line - 1) : -1) {
    const spaces = /^( {1,2}|\t)?/.exec(text.text.slice(line, line + 2))![0].length;
    text =
      direction > 0
        ? text.replace(line, line, RichText.plain(STEP))
        : text.replace(line, line + spaces);
    const by = (at: number): number =>
      direction > 0
        ? at + (at >= line && (at > line || line < from.offset) ? STEP.length : 0)
        : Math.max(Math.min(at, line), at - (at > line ? spaces : 0));
    [anchor, focus] = [by(anchor), by(focus)];
  }
  return {
    document: withBlock(document, { ...block, text }),
    selection: {
      anchor: { block: block.id, offset: anchor },
      focus: { block: block.id, offset: focus },
    },
  };
}

/** Whether the source lets a block go elsewhere. It does with all that was put in here. */
const isMovable = (block: DocumentBlock): boolean =>
  isListKind(block.kind) && (block.movable === true || block.id.startsWith(NEW_ID));

/** Where a block with all that is inside it ends. */
function endOf({ blocks }: Document, index: number): number {
  let end = index + 1;
  while (isInside(blocks[end], blocks[index]!)) end++;
  return end;
}

/**
 * Puts the selected items of lists into the item before them, or takes them out of the one they are in. What follows an
 * item that comes out goes into it, so that no line changes its place.
 */
export function indent(draft: Draft, direction: -1 | 1): Draft {
  let { document } = draft;
  if (!takesAll(document)) return draft;
  let until = -1;
  for (const { id } of selectedBlocks(draft)) {
    const at = indexOf(document, id);
    if (at < until) continue;
    until = endOf(document, at);
    const moves = direction > 0 ? canGoIn(document, at) : canComeOut(document, at);
    if (!moves) continue;
    const { blocks } = document;
    const deepened = blocks.slice(at, until).map((block, i) => {
      const { start, ...others } = block;
      const depth = block.depth + direction;
      return i > 0 && start !== undefined ? { ...others, start, depth } : { ...others, depth };
    });
    document = withBlocks(document, blocks.toSpliced(at, until - at, ...deepened));
  }
  return document === draft.document
    ? draft
    : { document, selection: draft.selection, rearranged: true };
}

function canGoIn({ blocks }: Document, at: number): boolean {
  const block = blocks[at]!;
  if (!isMovable(block)) return false;
  let before = at - 1;
  while (isInside(blocks[before], block)) before--;
  const target = blocks[before];
  return (
    target !== undefined &&
    target.section === block.section &&
    target.depth === block.depth &&
    isListKind(target.kind)
  );
}

function canComeOut(document: Document, at: number): boolean {
  const { blocks } = document;
  const block = blocks[at]!;
  if (!isMovable(block) || block.depth === 0) return false;
  let holder = at - 1;
  while (blocks[holder]!.depth >= block.depth) holder--;
  if (!isListKind(blocks[holder]!.kind)) return false;
  const end = endOf(document, holder);
  for (let i = endOf(document, at); i < end; i++)
    if (blocks[i]!.depth === block.depth && !isMovable(blocks[i]!)) return false;
  return true;
}

export function toggleTodo(draft: Draft, id: string): Draft {
  const block = draft.document.blocks.find((other) => other.id === id);
  if (block?.checked === undefined) return draft;
  return { ...draft, document: withBlock(draft.document, { ...block, checked: !block.checked }) };
}

/** Puts in what may be several blocks. The first goes on with the text before the caret, the last with that after. */
export function insertPieces(selected: Draft, pieces: readonly Piece[]): Draft {
  if (!pieces.length) return selected;
  const removed = removeSelected(selected);
  const { document, selection } = removed;
  const { block: id, offset } = selection.focus;
  const block = textBlock(document, id)!;
  if (isPart(block)) return insertText(removed, inOnePart(block, pieces));
  const index = indexOf(document, id);
  const { blocks } = document;
  const [begin, end] = [pieces[0]!, pieces.at(-1)!];
  const isAlone = !block.text.length && block.kind === 'paragraph';
  // Code has nothing to do with the text around it.
  const gap: Piece = { kind: 'paragraph', text: RichText.empty };
  const [first, ...others] = [
    ...(begin.kind === 'code' ? [gap] : []),
    ...pieces,
    ...(end.kind === 'code' ? [{ ...gap, depth: end.depth ?? 0 }] : []),
  ];
  const { depth: _, kind, text: words, ...own } = first!;
  const text = block.text.slice(0, offset).concat(words);
  const head: TextBlock = {
    ...block,
    ...(isAlone && { ...own, kind: kind as BlockKind }),
    ...(isAlone && kind === 'callout' && { removable: true as const }),
    text,
  };
  const tail = block.text.slice(offset);
  if (!others.length)
    return {
      document: withBlock(document, { ...head, text: text.concat(tail) }),
      selection: caret(id, text.length),
    };
  const placed = placedAfter(document, index, others);
  const last = placed.pop()!;
  const kept = isAlone && begin.kind === 'code' ? [] : [head];
  if (end.kind === 'code' && !tail.length) {
    // Before the caption.
    const code = placed.at(-2)!;
    return {
      document: withBlocks(document, blocks.toSpliced(index, 1, ...kept, ...placed)),
      selection: atEnd(code),
    };
  }
  const finish = { ...last, text: last.text.concat(tail) };
  return {
    document: withBlocks(document, blocks.toSpliced(index, 1, ...kept, ...placed, finish)),
    selection: caret(last.id, last.text.length),
  };
}

/** Several blocks as the text of one that cannot be divided. */
function inOnePart({ kind }: TextBlock, pieces: readonly Piece[]): RichText {
  if (kind === 'code') return RichText.plain(pieces.map(({ text }) => text.text).join('\n'));
  let all = pieces.reduce(
    (before, { text }) =>
      (before.length ? before.concat(RichText.plain('\n')) : before).concat(text),
    RichText.empty,
  );
  if (kind !== 'title') return all;
  for (let at = all.text.indexOf('\n'); at >= 0; at = all.text.indexOf('\n'))
    all = all.replace(at, at + 1, RichText.plain(' '));
  return all;
}
