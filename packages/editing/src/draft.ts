import type { InlineStyle, TextKind } from '@turner/core';
import type { TextPosition } from '@turner/typeset/carets';
import {
  type Document,
  type DocumentBlock,
  holdsOthers,
  isListKind,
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
  /** Marks chosen for what is typed next, while there is no text to carry them. */
  readonly pending?: Marks | undefined;
}

/** A block to be put in, not yet placed. */
export interface Piece {
  readonly kind: TextKind;
  readonly text: RichText;
  readonly checked?: boolean;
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

const isInside = (block: DocumentBlock | undefined, outer: DocumentBlock): boolean =>
  block !== undefined && block.section === outer.section && block.depth > outer.depth;

const hasOthersInside = ({ blocks }: Document, index: number): boolean =>
  isInside(blocks[index + 1], blocks[index]!);

/** Once gone, there would be no edit to bring it back. */
const isFixed = ({ kind }: DocumentBlock): boolean => kind === 'solid' || kind === 'callout';

/** Removing what is between two line breaks must not leave an empty line: that is where a block ends. */
function cut(text: RichText, from: number, to: number): RichText {
  const rest = text.replace(from, to);
  const emptied = rest.text[from - 1] === '\n' && rest.text[from] === '\n';
  return emptied ? rest.replace(from, from + 1) : rest;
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
    const text = cut(first.text, from.offset, to.offset);
    return { document: withBlock(document, { ...first, text }), selection };
  }

  const [begin, finish] = [indexOf(document, first.id), indexOf(document, last.id)];
  // From the end backwards, as whatever still has something inside has to stay, if only without its words.
  const remaining = (withLast: boolean): DocumentBlock[] => {
    const kept: DocumentBlock[] = [];
    let next = blocks[finish + 1];
    for (let i = finish; i > begin; i--) {
      const block = blocks[i]!;
      const stays = isFixed(block) || isInside(next, block) || (i === finish && withLast);
      if (!stays) continue;
      const text = block === last ? last.text.slice(to.offset) : RichText.empty;
      kept.unshift(block.kind === 'solid' ? block : { ...block, text });
      next = block;
    }
    return kept;
  };
  let kept = remaining(first.section !== last.section);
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

/** The marks that text typed now would have. */
export function marksFor(draft: Draft): Marks {
  if (draft.pending) return draft.pending;
  const { from } = ordered(draft);
  const { text } = textBlock(draft.document, from.block)!;
  return text.marksAt(isCollapsed(draft.selection) ? from.offset : from.offset + 1);
}

/** Makes blocks of pieces, to go after the one at `index`. If that has others inside, they go first among those. */
function placedAfter(document: Document, index: number, pieces: readonly Piece[]): TextBlock[] {
  const { section, depth } = document.blocks[index]!;
  const inside = hasOthersInside(document, index) ? 1 : 0;
  return pieces.map((piece) => ({ ...piece, id: temporaryId(), section, depth: depth + inside }));
}

/** Ends the paragraph at the caret. */
export function splitBlock(selected: Draft): Draft {
  const { document, selection } = removeSelected(selected);
  const { offset } = selection.focus;
  const block = textBlock(document, selection.focus.block)!;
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
  const { text } = textBlock(draft.document, id)!.text;
  const [before, after] = [text[offset - 1] === '\n', text[offset] === '\n'];
  if (!before && !after) return insertText(draft, '\n');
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
  if (direction < 0 && block.kind !== 'paragraph') {
    const plain = withKind(document, block, 'paragraph');
    if (plain !== document) return { document: plain, selection };
  }
  const index = indexOf(document, block.id);
  return direction < 0 ? join(draft, index - 1) : join(draft, index);
}

/** Joins the block at `above` with the next, or if that cannot be, brings the caret over the edge between them. */
function join(draft: Draft, above: number): Draft {
  const { document, selection } = draft;
  const { blocks } = document;
  const [upper, lower] = [blocks[above], blocks[above + 1]];
  if (!upper || !lower) return draft;
  const without = (index: number) => withBlocks(document, blocks.toSpliced(index, 1));
  const { block: here } = selection.focus;
  if (upper.kind === 'solid' || lower.kind === 'solid') {
    // An empty paragraph beside a picture can go. The picture stays.
    const own = here === lower.id ? above + 1 : above;
    const { block, offset } = moved(document, selection.focus, own > above ? -1 : 1, 'character');
    const empty = !textBlock(document, here)!.text.length && !isFixed(blocks[own]!);
    const goes = empty && block !== here && !hasOthersInside(document, own);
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

/** The document with a block turned into another kind; the same if it cannot be. */
function withKind(document: Document, block: TextBlock, kind: TextKind, checked = false): Document {
  if (block.kind === kind || isFixed(block)) return document;
  const { id, section, depth, text } = block;
  const todo = kind === 'todo' && { checked };
  const changed: TextBlock = { id, kind, section, depth, text, ...todo };
  if (!holdsOthers(changed) && hasOthersInside(document, indexOf(document, id))) return document;
  return withBlock(document, changed);
}

function selectedBlocks(draft: Draft): TextBlock[] {
  const { from, to } = ordered(draft);
  const { document } = draft;
  return document.blocks
    .slice(indexOf(document, from.block), indexOf(document, to.block) + 1)
    .filter((block) => block.kind !== 'solid');
}

/** Turns all blocks touched by the selection into one kind, or back into paragraphs if they are that already. */
export function toggleKind(draft: Draft, kind: TextKind): Draft {
  const touched = selectedBlocks(draft);
  const to = touched.every((block) => block.kind === kind) ? 'paragraph' : kind;
  let { document } = draft;
  for (const block of touched) document = withKind(document, block, to);
  return document === draft.document ? draft : { document, selection: draft.selection };
}

/** Gives the selected text a style, or takes it away if all of it has it. */
export function toggleStyle(draft: Draft, style: InlineStyle): Draft {
  if (isCollapsed(draft.selection)) {
    const marks = marksFor(draft);
    const others = marks.styles.filter((other) => other !== style);
    const styles = others.length < marks.styles.length ? others : [...others, style];
    return { ...draft, pending: { ...marks, styles } };
  }
  const { from, to } = ordered(draft);
  const parts = selectedBlocks(draft).map((block) => ({
    block,
    begin: block.id === from.block ? from.offset : 0,
    finish: block.id === to.block ? to.offset : block.text.length,
  }));
  const on = !parts.every(({ block, begin, finish }) => block.text.has(style, begin, finish));
  let { document } = draft;
  for (const { block, begin, finish } of parts)
    document = withBlock(document, { ...block, text: block.text.styled(style, on, begin, finish) });
  return { document, selection: draft.selection };
}

export function toggleTodo(draft: Draft, id: string): Draft {
  const block = draft.document.blocks.find((other) => other.id === id);
  if (block?.checked === undefined) return draft;
  return { ...draft, document: withBlock(draft.document, { ...block, checked: !block.checked }) };
}

/** What typed at the start of a paragraph and followed by a space makes it another kind. */
const SHORTCUTS: readonly [RegExp, TextKind][] = [
  [/^[-*+•]$/, 'bullet'],
  [/^1[.)]$/, 'number'],
  [/^\[[ xX]?\]$/, 'todo'],
  [/^#$/, 'heading1'],
  [/^##$/, 'heading2'],
  [/^###$/, 'heading3'],
  [/^[>"“]$/, 'quote'],
];

/** To be asked after a space has been typed. Null if that was only a space. */
export function shortcut({ document, selection }: Draft): Draft | null {
  const { block: id, offset } = selection.focus;
  const block = textBlock(document, id);
  if (block?.kind !== 'paragraph' || block.text.text[offset - 1] !== ' ') return null;
  const typed = block.text.text.slice(0, offset - 1);
  const kind = SHORTCUTS.find(([pattern]) => pattern.test(typed))?.[1];
  if (!kind) return null;
  const bare = { ...block, text: block.text.slice(offset) };
  const plain = withBlock(document, bare);
  return { document: withKind(plain, bare, kind, /x/i.test(typed)), selection: caret(id, 0) };
}

/** Puts in what may be several blocks. The first goes on with the text before the caret, the last with that after. */
export function insertPieces(selected: Draft, pieces: readonly Piece[]): Draft {
  const [first, ...others] = pieces;
  if (!first) return selected;
  const { document, selection } = removeSelected(selected);
  const { block: id, offset } = selection.focus;
  const block = textBlock(document, id)!;
  const index = indexOf(document, id);
  const takesKind = !block.text.length && block.kind === 'paragraph';
  const text = block.text.slice(0, offset).concat(first.text);
  const head: TextBlock = { ...block, ...(takesKind && first), text };
  const tail = block.text.slice(offset);
  if (!others.length)
    return {
      document: withBlock(document, { ...head, text: text.concat(tail) }),
      selection: caret(id, text.length),
    };
  const placed = placedAfter(document, index, others);
  const last = placed.pop()!;
  const end = { ...last, text: last.text.concat(tail) };
  return {
    document: withBlocks(document, document.blocks.toSpliced(index, 1, head, ...placed, end)),
    selection: caret(last.id, last.text.length),
  };
}

/** What is selected, as blocks by themselves. */
export function selectedPieces(draft: Draft): Piece[] {
  if (isCollapsed(draft.selection)) return [];
  const { from, to } = ordered(draft);
  return selectedBlocks(draft).map(({ id, kind, text, checked }) => {
    const finish = id === to.block ? to.offset : text.length;
    const begin = id === from.block ? from.offset : 0;
    return {
      kind: kind === 'callout' ? 'quote' : kind,
      text: text.slice(begin, finish),
      ...(checked !== undefined && { checked }),
    };
  });
}
