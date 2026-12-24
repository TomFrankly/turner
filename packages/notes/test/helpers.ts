import type { Block, Book, Inline } from '@turner/core';
import type { NotionBlock, NotionRichText } from '../src/index.ts';

export const run = (
  text: string,
  annotations: NotionRichText['annotations'] = {},
  href: string | null = null,
): NotionRichText => ({
  type: 'text',
  text: { content: text, link: href ? { url: href } : null },
  annotations: { bold: false, italic: false, code: false, color: 'default', ...annotations },
  plain_text: text,
  href,
});

const rich = (text: string | NotionRichText[]): NotionRichText[] =>
  typeof text === 'string' ? [run(text)] : text;

/** A block as the API returns it, with its children attached. */
export const block = (
  type: string,
  body: Record<string, unknown> = {},
  children: NotionBlock[] = [],
): NotionBlock =>
  ({
    object: 'block',
    type,
    [type]: body,
    has_children: children.length > 0,
    children,
  }) as NotionBlock;

export const text = (
  type: string,
  words: string | NotionRichText[],
  children: NotionBlock[] = [],
  body: Record<string, unknown> = {},
): NotionBlock => block(type, { rich_text: rich(words), color: 'default', ...body }, children);

export const p = (words: string | NotionRichText[], children: NotionBlock[] = []): NotionBlock =>
  text('paragraph', words, children);

/** Prose of about `count` words, never the same sentence twice running. */
export function prose(count: number, seed = 1): string {
  const words =
    'the harbour lay quiet under a grey sky while two boats waited for the turn of the tide and nobody spoke of going'.split(
      ' ',
    );
  let state = seed;
  const out: string[] = [];
  while (out.length < count) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out.push(words[state % words.length]!);
  }
  return `${out.join(' ')}.`;
}

export const plain = (inlines: readonly Inline[]): string =>
  inlines.map((r) => r.text + (r.break ? '\n' : '')).join('');

export function blockText(b: Block): string {
  switch (b.type) {
    case 'paragraph':
    case 'heading':
    case 'attribution':
      return plain(b.inlines);
    case 'quote':
    case 'callout':
      return b.blocks.map(blockText).join('\n');
    case 'verse':
      return b.lines.map((line) => plain(line.inlines)).join('\n');
    case 'list':
      return b.items.map((item) => item.blocks.map(blockText).join('\n')).join('\n');
    case 'code':
      return [b.text, plain(b.caption ?? [])].join('\n');
    case 'image':
      return plain(b.caption ?? []);
    case 'table':
      return b.rows.map((row) => row.map(plain).join('\n')).join('\n');
    case 'equation':
      return b.tex;
    case 'break':
    case 'divider':
      return '';
  }
}

export const bookText = (book: Book): string =>
  book.sections.map((s) => [s.title ?? '', ...s.blocks.map(blockText)].join('\n')).join('\n');

/** One line per block, to compare structure at a glance. */
export const outline = (book: Book): string[] =>
  book.sections.flatMap((s) => [
    `${s.kind}: ${s.title ?? '-'}`,
    ...s.blocks.map((b) => (b.type === 'heading' ? `h${b.level} ${blockText(b)}` : b.type)),
  ]);
