import type { Block, Book, Inline, Section, TableBlock } from '@turner/core';
import { splitLines } from '@turner/prose';
import { CENTRED, RIGHT, verseLead } from './lines.ts';

/** A rich text object, as it is sent to Notion's API. */
export type TextRequest = {
  annotations?: Partial<
    Record<'bold' | 'italic' | 'underline' | 'strikethrough' | 'code', true>
  > & {
    color?: 'yellow_background';
  };
} & (
  | { type: 'text'; text: { content: string; link?: { url: string } } }
  | { type: 'equation'; equation: { expression: string } }
);

type BlockType =
  | 'paragraph'
  | 'quote'
  | 'callout'
  | 'divider'
  | 'bulleted_list_item'
  | 'numbered_list_item'
  | 'to_do'
  | 'table'
  | 'table_row'
  | 'heading_1'
  | 'heading_2'
  | 'heading_3'
  | 'heading_4';

interface BlockBody {
  rich_text?: TextRequest[];
  children?: BlockRequest[];
  icon?: { type: 'emoji'; emoji: string };
  checked?: boolean;
  list_start_index?: number;
  table_width?: number;
  has_column_header?: boolean;
  has_row_header?: boolean;
  cells?: TextRequest[][];
}

/** A block, as it is sent to Notion's API. Its contents are under the key named by `type`. */
export type BlockRequest = { type: BlockType } & Partial<Record<BlockType, BlockBody>>;

/** Notion's limits. It does not say what it counts as a character; UTF-16 units are the strictest reading. */
const TEXT_LENGTH = 2000;
const TEXTS = 100;
/** A request holds 500 kB. This much text of one block leaves room for others, and for the names around it. */
const BLOCK_BYTES = 300_000;

const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The furthest place up to `limit` where text can be cut without parting what is seen as one character. */
export function cutAt(text: string, limit: number): number {
  if (text.length <= limit) return text.length;
  const at = graphemes.segment(text).containing(limit)!.index;
  if (at > 0 || limit < TEXT_LENGTH) return at;
  // One character with thousands of marks.
  return /[\uDC00-\uDFFF]/.test(text[limit]!) ? limit - 1 : limit;
}

/** The text of one block, filled as far as Notion allows. */
class Filling {
  texts: TextRequest[] = [];
  bytes = 0;

  /** Adds text, or returns false and stays as it was if there is no room for it. */
  add(runs: readonly TextRequest[]): boolean {
    const texts = [...this.texts];
    let bytes = this.bytes;
    for (const run of runs) {
      const last = texts.at(-1);
      if (run.type === 'equation') {
        texts.push(run);
        bytes += encoder.encode(run.equation.expression).length;
        continue;
      }
      let { content } = run.text;
      bytes += encoder.encode(content).length;
      if (last?.type === 'text' && isAlike(last, run)) {
        const fitting = cutAt(content, TEXT_LENGTH - last.text.content.length);
        texts[texts.length - 1] = {
          ...last,
          text: { ...last.text, content: last.text.content + content.slice(0, fitting) },
        };
        content = content.slice(fitting);
      }
      while (content !== '') {
        const fitting = cutAt(content, TEXT_LENGTH);
        texts.push({ ...run, text: { ...run.text, content: content.slice(0, fitting) } });
        content = content.slice(fitting);
      }
      if (texts.length > TEXTS) return false;
    }
    if (texts.length > TEXTS || (bytes > BLOCK_BYTES && this.texts.length > 0)) return false;
    this.texts = texts;
    this.bytes = bytes;
    return true;
  }
}

type PlainText = Extract<TextRequest, { type: 'text' }>;

const isAlike = (a: PlainText, b: PlainText): boolean =>
  a.text.link?.url === b.text.link?.url &&
  JSON.stringify(a.annotations) === JSON.stringify(b.annotations);

const plain = (content: string): PlainText => ({ type: 'text', text: { content } });

function requestOf(run: Inline, isLead: boolean): TextRequest {
  const styles = new Set(run.styles);
  const annotations: TextRequest['annotations'] = {
    // Notion has no small capitals. Where they open a line they tell who speaks, as bold type can.
    ...((styles.has('bold') || (isLead && styles.has('smallcaps'))) && { bold: true }),
    ...(styles.has('italic') && { italic: true }),
    ...(styles.has('underline') && { underline: true }),
    ...(styles.has('strikethrough') && { strikethrough: true }),
    ...(styles.has('code') && { code: true }),
    ...(styles.has('highlight') && { color: 'yellow_background' }),
  };
  const styled = Object.keys(annotations).length > 0 ? { annotations } : {};
  if (run.equation && run.equation.length <= 1000)
    return { type: 'equation', equation: { expression: run.equation }, ...styled };
  const link = run.link && run.link.length <= TEXT_LENGTH ? { link: { url: run.link } } : {};
  return { type: 'text', text: { content: run.text, ...link }, ...styled };
}

const isWordStart = (text: string | undefined): boolean => /^[\p{L}\p{N}]/u.test(text ?? '');

/** Lines of text, each after the same mark or one of its own. */
function linesOf(inlines: readonly Inline[], lead = ''): TextRequest[] {
  return splitLines(inlines).flatMap((line, i) => [
    ...(i > 0 || lead ? [plain((i > 0 ? '\n' : '') + lead)] : []),
    ...line.map((run, k) => requestOf(run, k === 0 && !isWordStart(line[1]?.text))),
  ]);
}

/** A block as text within another, or null if it needs a block of its own. */
function passageOf(block: Block): TextRequest[] | null {
  switch (block.type) {
    case 'paragraph':
      return linesOf(block.inlines);
    case 'attribution':
      return linesOf(block.inlines, RIGHT);
    case 'verse':
      return block.lines.flatMap(({ indent, inlines }, i) => [
        plain((i > 0 ? '\n' : '') + verseLead(indent)),
        ...inlines.map((run) => requestOf(run, false)),
      ]);
    case 'break':
      return [plain(block.ornament ? '* * *' : '*')];
    case 'quote': {
      const [inner, ...others] = block.blocks;
      if (block.variant !== 'inscription' || inner?.type !== 'paragraph' || others.length > 0)
        return null;
      return linesOf(inner.inlines, CENTRED);
    }
    default:
      return null;
  }
}

function heading(level: number, text: string | readonly Inline[]): BlockRequest {
  const type = `heading_${Math.min(4, level)}` as BlockType;
  const filling = new Filling();
  if (!filling.add(typeof text === 'string' ? [plain(text)] : linesOf(text)))
    throw new Error('A heading is longer than a block of Notion can be');
  return { type, [type]: { rich_text: filling.texts } };
}

/** @param top level of the headings that start chapters */
function pack(blocks: readonly Block[], top: number): BlockRequest[] {
  // What goes on after an interruption has to stay in one block with it.
  const units: (TextRequest[] | Block)[] = [];
  let interrupted = false;
  for (const block of blocks) {
    const text = passageOf(block);
    const last = units.at(-1);
    if (!text) units.push(block);
    else if (interrupted && block.type === 'paragraph' && block.continuation && Array.isArray(last))
      last.push(plain('\n'), ...text);
    else units.push(text);
    interrupted = text !== null && block.type !== 'paragraph' && block.type !== 'break';
  }

  const out: (Filling | BlockRequest)[] = [];
  for (const unit of units) {
    const last = out.at(-1);
    if (!Array.isArray(unit)) out.push(...blockOf(unit, top));
    else if (!(last instanceof Filling && last.add([plain('\n\n'), ...unit]))) {
      const filling = new Filling();
      if (!filling.add(unit))
        throw new Error('A paragraph changes its style too often for one block of Notion');
      out.push(filling);
    }
  }
  return out.map((block) =>
    block instanceof Filling ? { type: 'paragraph', paragraph: { rich_text: block.texts } } : block,
  );
}

function blockOf(block: Block, top: number): BlockRequest[] {
  switch (block.type) {
    case 'heading':
      return [heading(top + block.level, block.inlines)];
    case 'divider':
      return [{ type: 'divider', divider: {} }];
    case 'quote':
      return [container('quote', block.blocks, top)];
    case 'callout':
      return [
        container('callout', block.blocks, top, {
          ...(block.icon && { icon: { type: 'emoji', emoji: block.icon } }),
        }),
      ];
    case 'list':
      return block.items.map(({ blocks, checked }, i) =>
        container(LISTS[block.marker], blocks, top, {
          ...(block.marker === 'todo' && { checked: checked === true }),
          ...(i === 0 && block.start !== undefined && { list_start_index: block.start }),
        }),
      );
    case 'table':
      return table(block);
    default:
      throw new Error(`Blocks of the type “${block.type}” cannot be written to Notion yet`);
  }
}

const LISTS = {
  bullet: 'bulleted_list_item',
  number: 'numbered_list_item',
  todo: 'to_do',
} as const;

/** The first paragraphs are the text of the block itself; whatever follows stands inside it. */
function container(
  type: BlockType,
  blocks: readonly Block[],
  top: number,
  body: BlockBody = {},
): BlockRequest {
  const inner = pack(blocks, top);
  const own = inner[0]?.type === 'paragraph' ? inner.shift() : undefined;
  return {
    type,
    [type]: {
      rich_text: own?.paragraph?.rich_text ?? [],
      ...body,
      ...(inner.length > 0 && { children: inner }),
    },
  };
}

function table({ rows, headerRow, headerColumn, caption }: TableBlock): BlockRequest[] {
  const width = Math.max(1, ...rows.map((row) => row.length));
  const cellOf = (inlines: readonly Inline[] = []): TextRequest[] => {
    const filling = new Filling();
    if (!filling.add(linesOf(inlines))) throw new Error('A table cell is too long for Notion');
    return filling.texts;
  };
  return [
    {
      type: 'table',
      table: {
        table_width: width,
        has_column_header: headerRow === true,
        has_row_header: headerColumn === true,
        children: rows.map((row) => ({
          type: 'table_row',
          table_row: { cells: Array.from({ length: width }, (_, i) => cellOf(row[i])) },
        })),
      },
    },
    ...(caption ? [{ type: 'paragraph' as const, paragraph: { rich_text: cellOf(caption) } }] : []),
  ];
}

const isDisplay = (section: Section | undefined): boolean =>
  section?.kind === 'dedication' || section?.kind === 'epigraph';

const capitalised = (word: string): string => word[0]!.toUpperCase() + word.slice(1);

/**
 * Writes a book as the blocks of a page, in as few as Notion allows. `notionToBook` makes the same book of them, except
 * that small capitals become bold type or are lost, quotations lose their variant unless they are inscriptions, and a
 * paragraph that goes on after a quotation counts as a new one.
 */
export function bookToBlocks({ meta, sections }: Book): BlockRequest[] {
  const hasParts = sections.some(({ kind }) => kind === 'part');
  const top = hasParts ? 2 : 1;
  return sections.flatMap((section, i): BlockRequest[] => {
    const { kind, label, title, blocks } = section;
    const counts = label && meta.division && !title && /^(?:[IVXLCDM]+|\d+)$/.test(label);
    const words = [counts ? `${meta.division} ${label}` : label, title].filter(Boolean).join('\n');
    const text = pack(blocks, top);
    if (isDisplay(section)) return [heading(top, capitalised(kind)), ...text];
    if (words) return [heading(kind === 'part' ? 1 : top, words), ...text];
    if (i === 0) return text;
    if (isDisplay(sections[i - 1])) return [{ type: 'divider', divider: {} }, ...text];
    return [heading(top, capitalised(kind)), ...text];
  });
}
