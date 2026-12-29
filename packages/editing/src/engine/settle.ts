import { type Document, type DocumentBlock, holdsOthers, type TextBlock } from '../document.ts';
import { isFixed, isInside } from '../draft.ts';
import { RichText } from '../rich-text.ts';

/**
 * Keeps a change to what can be saved. Pictures, callouts and whatever still has others inside come back if they were
 * taken out; blocks stay as deep as they were and in their section; new ones go only as deep as leaves the others in
 * place; and no block has an empty line. Gives `after` itself if there is nothing to put right.
 */
export function settle(before: Document, after: Document): Document {
  if (after.blocks === before.blocks) return after;
  const order = new Map(before.blocks.map((block, i) => [block.id, i]));
  const present = new Set<string>();
  let last = -1;
  for (const { id } of after.blocks) {
    const index = order.get(id);
    if (index === undefined) continue;
    // Nothing can be moved.
    if (index <= last) return before;
    last = index;
    present.add(id);
  }

  const merged = withReturned(before, after, present);
  if (!merged.some(({ kind }) => kind !== 'solid')) return before;

  /** The next block that was there before, for each. */
  const following: (DocumentBlock | undefined)[] = [];
  let next: DocumentBlock | undefined;
  for (let i = merged.length - 1; i >= 0; i--) {
    following[i] = next;
    const index = order.get(merged[i]!.id);
    if (index !== undefined) next = before.blocks[index];
  }

  const settled: DocumentBlock[] = [];
  let changed = merged !== after.blocks;
  merged.forEach((block, i) => {
    const index = order.get(block.id);
    const was = index === undefined ? undefined : before.blocks[index]!;
    const [previous, follower] = [settled.at(-1), following[i]];
    const own = was
      ? asBefore(block, was, follower)
      : placed(block, previous, follower, merged[i + 1]);
    const right = same(own, block) ? block : own;
    if (right !== block) changed = true;
    settled.push(right);
  });
  return changed ? { ...after, blocks: settled } : after;
}

function withReturned(
  { blocks }: Document,
  after: Document,
  present: ReadonlySet<string>,
): readonly DocumentBlock[] {
  const returned = new Set<DocumentBlock>();
  let next: DocumentBlock | undefined;
  for (const block of blocks.toReversed()) {
    if (!present.has(block.id)) {
      if (!isFixed(block) && !isInside(next, block)) continue;
      returned.add(block);
    }
    next = block;
  }
  if (!returned.size) return after.blocks;
  const merged: DocumentBlock[] = [];
  const index = new Map(blocks.map((block, i) => [block.id, i]));
  /** Goes on with those that come back, up to the next that never went. */
  const putBack = (from: number) => {
    for (let i = from; blocks[i] && !present.has(blocks[i]!.id); i++) {
      const block = blocks[i]!;
      if (!returned.has(block)) continue;
      merged.push(block.kind === 'solid' ? block : { ...block, text: RichText.empty });
    }
  };
  putBack(0);
  for (const block of after.blocks) {
    merged.push(block);
    const at = index.get(block.id);
    if (at !== undefined) putBack(at + 1);
  }
  return merged;
}

function asBefore(
  block: DocumentBlock,
  was: DocumentBlock,
  follower: DocumentBlock | undefined,
): DocumentBlock {
  if (block === was) return block;
  if (was.kind === 'solid' || block.kind === 'solid') return was;
  const { section, depth } = was;
  const text = withoutEmptyLines(block.text);
  if (isFixed(was) || (isInside(follower, was) && block.kind !== was.kind)) return { ...was, text };
  const { start, ...others } = block;
  return { ...others, section, depth, text, ...(start === was.start && start && { start }) };
}

/** Puts a new block where it leaves those around it alone. */
function placed(
  block: DocumentBlock,
  previous: DocumentBlock | undefined,
  follower: DocumentBlock | undefined,
  next: DocumentBlock | undefined,
): DocumentBlock {
  if (block.kind === 'solid') return block;
  const section = Math.max(
    previous?.section ?? 0,
    Math.min(block.section, follower?.section ?? block.section),
  );
  const under = previous?.section === section ? previous : undefined;
  const deepest = under ? under.depth + (holdsOthers(under) ? 1 : 0) : 0;
  const least = follower?.section === section ? Math.min(follower.depth, deepest) : 0;
  const depth = Math.min(deepest, Math.max(least, block.depth));
  const { shell: _, start, ...others } = block;
  // The number that a list begins with goes over to a new first item.
  const begins = start !== undefined && start === follower?.start && next?.start === undefined;
  return {
    ...others,
    kind: block.kind === 'callout' ? 'quote' : block.kind,
    section,
    depth,
    text: withoutEmptyLines(block.text),
    ...(begins && { start }),
  };
}

function withoutEmptyLines(text: RichText): RichText {
  let kept = text;
  for (let at = kept.text.indexOf('\n\n'); at >= 0; at = kept.text.indexOf('\n\n', at))
    kept = kept.replace(at, at + 1);
  return kept;
}

const FIELDS = ['kind', 'section', 'depth', 'checked', 'start', 'text', 'shell'] as const;
const same = (a: DocumentBlock, b: DocumentBlock): boolean =>
  a === b || FIELDS.every((field) => (a as TextBlock)[field] === (b as TextBlock)[field]);
