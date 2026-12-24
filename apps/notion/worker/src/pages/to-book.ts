import type { RichTextItemResponse } from '@notionhq/client';
import type { Block, Inline, ListBlock, Section } from './book.ts';
import { belongsToPage, type BlockTree } from './read-blocks.ts';

/**
 * The body of a page as chapters. The largest heading in use starts a chapter; smaller ones stay in the text. Pictures,
 * embeds and attachments have no counterpart in a book, and only their captions are kept.
 */
export function toSections(trees: BlockTree[]): Section[] {
  const blocks = convertAll(trees);
  const top = Math.min(
    ...blocks.map((block) => (block.type === 'heading' ? block.level : Infinity)),
  );
  const sections: Section[] = [];
  let section: Section | undefined;
  const start = (title?: string) => {
    section = {
      id: `chapter-${sections.length + 1}`,
      kind: 'chapter',
      ...(title && { title }),
      blocks: [],
    };
    sections.push(section);
    return section;
  };
  for (const block of blocks) {
    if (block.type === 'heading' && block.level === top) start(plain(block.inlines));
    else if (block.type === 'heading')
      section!.blocks.push({ ...block, level: (block.level - top) as 1 | 2 });
    else (section ?? start()).blocks.push(block);
  }
  return sections;
}

export function countWords(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + countWords(item), 0);
  if (!value || typeof value !== 'object') return 0;
  const { text, ...rest } = value as { text?: unknown };
  const own = typeof text === 'string' ? (text.match(/\S+/g)?.length ?? 0) : 0;
  return own + countWords(Object.values(rest));
}

const markers = {
  bulleted_list_item: 'bullet',
  numbered_list_item: 'number',
  to_do: 'todo',
} as const;

/** Neighbouring list items of one kind become one list. */
function convertAll(trees: BlockTree[]): Block[] {
  const blocks: Block[] = [];
  let list: ListBlock | undefined;
  for (const tree of trees) {
    const { block } = tree;
    if (
      block.type !== 'bulleted_list_item' &&
      block.type !== 'numbered_list_item' &&
      block.type !== 'to_do'
    ) {
      list = undefined;
      blocks.push(...convert(tree));
      continue;
    }
    const marker = markers[block.type];
    if (list?.marker !== marker) {
      const start =
        block.type === 'numbered_list_item' && block.numbered_list_item.list_start_index;
      list = { type: 'list', marker, ...(start && { start }), items: [] };
      blocks.push(list);
    }
    const text =
      block.type === 'to_do'
        ? block.to_do.rich_text
        : block.type === 'numbered_list_item'
          ? block.numbered_list_item.rich_text
          : block.bulleted_list_item.rich_text;
    list.items.push({
      blocks: [...paragraph(text), ...inside(tree)],
      ...(block.type === 'to_do' && { checked: block.to_do.checked }),
    });
  }
  return blocks;
}

function convert(tree: BlockTree): Block[] {
  const { block } = tree;
  if (!belongsToPage(block)) return [];
  switch (block.type) {
    case 'paragraph':
      return [...paragraph(block.paragraph.rich_text), ...nested(tree)];
    case 'heading_1':
    case 'heading_2':
    case 'heading_3':
    case 'heading_4': {
      const level = Math.min(Number(block.type.at(-1)), 3) as 1 | 2 | 3;
      const text = (block as unknown as Record<string, { rich_text: RichTextItemResponse[] }>)[
        block.type
      ]!;
      const inlines = toInlines(text.rich_text);
      // A toggle heading holds the text under it.
      return [
        ...(inlines.length ? [{ type: 'heading' as const, level, inlines }] : []),
        ...inside(tree),
      ];
    }
    case 'toggle':
      return [...paragraph(block.toggle.rich_text), ...nested(tree)];
    case 'quote':
      return quote([...paragraph(block.quote.rich_text), ...inside(tree)]);
    case 'callout': {
      const blocks = [...paragraph(block.callout.rich_text), ...inside(tree)];
      const { icon } = block.callout;
      return blocks.length
        ? [{ type: 'callout', blocks, ...(icon?.type === 'emoji' && { icon: icon.emoji }) }]
        : [];
    }
    case 'code': {
      const { rich_text, language, caption } = block.code;
      const text = plainText(rich_text);
      return text.trim() ? [{ type: 'code', text, language, ...captioned(caption) }] : [];
    }
    case 'equation':
      return block.equation.expression
        ? [{ type: 'equation', tex: block.equation.expression }]
        : [];
    case 'divider':
      return [{ type: 'divider' }];
    case 'table': {
      const rows = tree.children.flatMap(({ block }) =>
        block.type === 'table_row' ? [block.table_row.cells.map(toInlines)] : [],
      );
      const { has_column_header: headerRow, has_row_header: headerColumn } = block.table;
      return rows.length ? [{ type: 'table', rows, headerRow, headerColumn }] : [];
    }
    case 'image':
      return caption(block.image.caption);
    case 'video':
      return caption(block.video.caption);
    case 'pdf':
      return caption(block.pdf.caption);
    case 'file':
      return caption(block.file.caption);
    case 'audio':
      return caption(block.audio.caption);
    case 'embed':
      return caption(block.embed.caption);
    case 'bookmark':
      return caption(block.bookmark.caption);
    default:
      // Columns, tabs, synced originals and meeting notes are containers. Anything else that Notion adds is skipped,
      // except for the blocks inside it.
      return inside(tree);
  }
}

function inside(tree: BlockTree): Block[] {
  return convertAll(tree.children);
}

/** Text indented under its parent. */
function nested(tree: BlockTree): Block[] {
  return quote(inside(tree));
}

function quote(blocks: Block[]): Block[] {
  return blocks.length ? [{ type: 'quote', blocks }] : [];
}

function paragraph(text: RichTextItemResponse[]): Block[] {
  const inlines = toInlines(text);
  return inlines.length ? [{ type: 'paragraph', inlines }] : [];
}

function caption(text: RichTextItemResponse[]): Block[] {
  const inlines = toInlines(text).map((run) => ({ ...run, styles: ['italic' as const] }));
  return inlines.length ? [{ type: 'paragraph', inlines, continuation: true }] : [];
}

function captioned(text: RichTextItemResponse[]): { caption?: Inline[] } {
  const inlines = toInlines(text);
  return inlines.length ? { caption: inlines } : {};
}

const styleNames = ['italic', 'bold', 'code', 'underline', 'strikethrough'] as const;

export function toInlines(text: RichTextItemResponse[]): Inline[] {
  const runs: Inline[] = [];
  let before = '';
  for (const item of text) {
    const styles = styleNames.filter((style) => item.annotations[style]);
    const literal = item.annotations.code || item.type === 'equation';
    const link = item.type === 'text' && linkOf(item.href);
    readable(item)
      .split(/\r?\n/)
      .forEach((line, index) => {
        if (index > 0 && runs.length) runs.at(-1)!.break = true;
        const collapsed = line.replace(/\s+/g, ' ');
        if (!collapsed) return;
        runs.push({
          text: literal ? collapsed : typographic(collapsed, before),
          ...(styles.length && { styles }),
          ...(link && { link }),
          ...(item.type === 'equation' && { equation: item.equation.expression }),
        });
        before = collapsed.at(-1)!;
      });
  }
  return runs.some((run) => run.text.trim()) ? runs : [];
}

/** Links between pages of Notion are relative, and lead nowhere from a book. */
function linkOf(href: string | null | undefined): string | undefined {
  return href && /^(https?:|mailto:)/i.test(href) ? href : undefined;
}

/** A mention repeats the title of another page, which not every reader of this one may be allowed to know. */
function readable(item: RichTextItemResponse): string {
  if (item.type !== 'mention') return item.plain_text;
  const { type } = item.mention;
  return type === 'user' || type === 'date' ? item.plain_text : 'a linked page';
}

function plainText(text: RichTextItemResponse[]): string {
  return text.map(readable).join('');
}

function plain(inlines: Inline[]): string {
  return inlines
    .map((run) => run.text + (run.break ? ' ' : ''))
    .join('')
    .trim();
}

/** Curls straight quotes. `before` is the character that precedes the text. */
function typographic(text: string, before: string): string {
  return (before + text)
    .replace(/(^|[\s([{\u2014\u2013\u201c\u2018])"/g, '$1\u201c')
    .replace(/"/g, '\u201d')
    .replace(/(^|[\s([{\u2014\u2013\u201c\u2018])'/g, '$1\u2018')
    .replace(/'/g, '\u2019')
    .slice(before.length);
}
