import type { BlockRequest } from '@turner/notes';
import type { BlockTree } from '../../src/pages/read-blocks.ts';

/** Notion takes 100 blocks in a list, 1,000 in a request and 500 kB in all. */
const LIST = 100;
const REQUEST = 1000;
const BYTES = 450_000;

const childrenOf = (block: BlockRequest): BlockRequest[] => block[block.type]?.children ?? [];

/** Notion shows numbered lists that start at another number than 1, but refuses to make any. */
export const withoutStarts = (blocks: readonly BlockRequest[]): BlockRequest[] =>
  blocks.map((block) => {
    const { list_start_index: _, ...body } = block[block.type]!;
    const children = childrenOf(block);
    return {
      ...block,
      [block.type]: { ...body, ...(children.length > 0 && { children: withoutStarts(children) }) },
    } as BlockRequest;
  });

export const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

export const countBlocks = (blocks: readonly BlockRequest[]): number =>
  blocks.reduce((sum, block) => sum + 1 + countBlocks(childrenOf(block)), 0);

/** Divides blocks into requests. */
export function batches(blocks: readonly BlockRequest[]): BlockRequest[][] {
  const out: BlockRequest[][] = [];
  let count = 0;
  let bytes = 0;
  for (const block of blocks) {
    const size = Buffer.byteLength(JSON.stringify(block)) + 1;
    const blocksIn = countBlocks([block]);
    const last = out.at(-1);
    if (last && last.length < LIST && count + blocksIn <= REQUEST && bytes + size <= BYTES) {
      last.push(block);
      count += blocksIn;
      bytes += size;
    } else {
      out.push([block]);
      count = blocksIn;
      bytes = size;
    }
  }
  return out;
}

interface Text {
  plain_text?: string;
  text?: { content?: string };
  equation?: { expression?: string };
  annotations?: Record<string, unknown>;
}

const STYLES = ['bold', 'italic', 'underline', 'strikethrough', 'code'];

/**
 * What a block says, in a form that is the same for a block to be written and for one that was read. Notion may divide
 * text otherwise than it was sent, and space is left out in case it tidies that.
 */
function signature(type: string, body: Record<string, unknown>, children: string[]): string {
  const runs: [string, string][] = [];
  // Pictures and equations by themselves have no text.
  const expression = (body.expression as string | undefined)?.replace(/\s+/g, '');
  const other = expression ?? (body.external as { url?: string } | undefined)?.url;
  const cells = Array.isArray(body.cells) ? (body.cells as Text[][]) : [];
  for (const item of [...((body.rich_text as Text[] | undefined) ?? []), ...cells.flat()]) {
    const words = item.equation?.expression ?? item.text?.content ?? item.plain_text ?? '';
    const text = words.replace(/\s+/g, '');
    if (text === '') continue;
    const style = STYLES.filter((name) => item.annotations?.[name] === true).join();
    const last = runs.at(-1);
    if (last?.[0] === style) last[1] += text;
    else runs.push([style, text]);
  }
  return JSON.stringify([type, runs, children, other]);
}

const wantedSignature = (block: BlockRequest): string =>
  signature(
    block.type,
    (block[block.type] ?? {}) as Record<string, unknown>,
    childrenOf(block).map(wantedSignature),
  );

const foundSignature = (block: BlockTree): string =>
  signature(
    block.type,
    (block as unknown as Record<string, Record<string, unknown>>)[block.type] ?? {},
    block.children.map(foundSignature),
  );

/** A new page often has an empty line where someone clicked. */
const EMPTY = signature('paragraph', {}, []);

export type PageState =
  | { kind: 'empty' }
  /** The page has the first blocks of the book, and nothing else. */
  | { kind: 'partial'; present: number }
  | { kind: 'complete' }
  /** The page has something that the book does not. */
  | { kind: 'other' };

export function compare(wanted: readonly BlockRequest[], found: readonly BlockTree[]): PageState {
  const present = found.map(foundSignature).filter((block) => block !== EMPTY);
  if (present.length === 0) return { kind: 'empty' };
  if (present.length > wanted.length) return { kind: 'other' };
  if (present.some((block, i) => block !== wantedSignature(wanted[i]!))) return { kind: 'other' };
  return present.length === wanted.length
    ? { kind: 'complete' }
    : { kind: 'partial', present: present.length };
}

/** Blocks to be written, as if they had been read. */
export const asRead = (blocks: readonly BlockRequest[]): BlockTree[] =>
  blocks.map((block) => ({
    ...block,
    children: asRead(childrenOf(block)),
  })) as unknown as BlockTree[];

/** Blocks to be added at the end of a page, or of a block on it. */
export interface Gap {
  parent: string;
  blocks: BlockRequest[];
}

const ownSignature = (block: { type: string }): string =>
  signature(
    block.type,
    (block as unknown as Record<string, Record<string, unknown>>)[block.type] ?? {},
    [],
  );

/** What is missing, at any depth, or null if there is something that is not wanted. */
export function gaps(
  parent: string,
  wanted: readonly BlockRequest[],
  found: readonly BlockTree[],
): Gap[] | null {
  const present = found.filter(
    (block) => block.children.length > 0 || foundSignature(block) !== EMPTY,
  );
  if (present.length > wanted.length) return null;
  const out: Gap[] = [];
  for (const [i, block] of present.entries()) {
    if (ownSignature(block) !== ownSignature(wanted[i]!)) return null;
    const inside = gaps(block.id, childrenOf(wanted[i]!), block.children);
    if (!inside) return null;
    out.push(...inside);
  }
  if (present.length < wanted.length) out.push({ parent, blocks: wanted.slice(present.length) });
  return out;
}

/** Notion takes blocks within blocks within blocks, but nothing further inside. */
const NESTED = 2;

/** As much of the blocks as Notion takes at once: what is left out comes after what is there, so it can be added. */
export function shallow(blocks: readonly BlockRequest[], levels = NESTED): BlockRequest[] {
  const out: BlockRequest[] = [];
  for (const block of blocks) {
    const children = childrenOf(block);
    // A table cannot be made without its rows.
    if (levels === 0 && block.type === 'table') break;
    const { children: _, ...body } = block[block.type]!;
    const kept = levels > 0 ? shallow(children.slice(0, LIST), levels - 1) : [];
    out.push({
      type: block.type,
      [block.type]: { ...body, ...(kept.length > 0 && { children: kept }) },
    });
  }
  return out;
}
