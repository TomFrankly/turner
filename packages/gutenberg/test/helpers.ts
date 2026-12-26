import { readFileSync } from 'node:fs';
import type { Block, Book, Section } from '@turner/core';

export const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.html.txt`, import.meta.url), 'utf8');

export function blockText(block: Block): string {
  switch (block.type) {
    case 'break':
      return '';
    case 'quote':
      return block.blocks.map(blockText).join('\n');
    case 'verse':
      return block.lines.map((line) => line.inlines.map((run) => run.text).join('')).join('\n');
    case 'paragraph':
    case 'heading':
    case 'attribution':
      return block.inlines.map((run) => run.text + (run.break ? '\n' : '')).join('');
    case 'table':
      return block.rows
        .map((row) => row.map((cell) => cell.map((run) => run.text).join('')).join(' '))
        .join('\n');
    default:
      throw new Error(`A Gutenberg text has no ${block.type} blocks`);
  }
}

export const sectionText = (section: Section): string => section.blocks.map(blockText).join('\n');

export const outline = (book: Book): string[] =>
  book.sections.map(({ kind, label, title }) => [kind, label, title].filter(Boolean).join(' | '));

/** Letters and digits only, so that punctuation and case may differ. */
export const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ');
