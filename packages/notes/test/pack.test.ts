import { existsSync, readFileSync, readdirSync } from 'node:fs';
import type { Block, Book, Inline } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { bookToBlocks, notionToBook, type BlockRequest, type NotionBlock } from '../src/index.ts';
import { cutAt } from '../src/pack.ts';

const book = (...blocks: Block[]): Book => ({
  meta: { title: 'Tides', author: 'A. Pilot', language: 'en' },
  sections: [{ id: 'a', kind: 'chapter', blocks }],
});
const p = (...inlines: Inline[]): Block => ({ type: 'paragraph', inlines });
const textsOf = (block: BlockRequest) => block[block.type]!.rich_text!;
const contents = (block: BlockRequest) =>
  textsOf(block).map((item) => (item.type === 'text' ? item.text.content : ''));
const read = (blocks: BlockRequest[]) =>
  notionToBook({ blocks: blocks as NotionBlock[] }, { title: 'Tides' });
const again = (...blocks: Block[]) => read(bookToBlocks(book(...blocks))).sections[0]!.blocks;

describe('filling blocks', () => {
  it('joins paragraphs, and fills each piece of text', () => {
    const blocks = bookToBlocks(
      book(...Array.from({ length: 30 }, () => p({ text: 'abcdefghi '.repeat(30).trim() }))),
    );
    expect(blocks).toHaveLength(1);
    expect(contents(blocks[0]!).map((text) => text.length)).toEqual([2000, 2000, 2000, 2000, 1028]);
  });

  it('starts a block after a hundred pieces, between paragraphs', () => {
    const blocks = bookToBlocks(
      book(
        ...Array.from({ length: 80 }, () =>
          p({ text: 'Tide ' }, { text: 'out', styles: ['italic'] }),
        ),
      ),
    );
    expect(blocks.map((block) => textsOf(block).length)).toEqual([100, 60]);
  });

  it('never parts what is seen as one character', () => {
    const family = '👩‍👩‍👧';
    const text = `${'a'.repeat(1996)}${family}b`;
    expect(cutAt(text, 2000)).toBe(1996);
    expect(cutAt(`${'a'.repeat(1999)}e\u0301`, 2000)).toBe(1999);
    const [block] = bookToBlocks(
      book(p({ text: 'a'.repeat(1990) }), p({ text: `12345678${family}` })),
    );
    expect(contents(block!)[1]).toBe(family);
    expect(again(p({ text }))).toEqual([p({ text })]);
  });
});

describe('what Notion has no blocks for', () => {
  const verse: Block = {
    type: 'verse',
    lines: [
      { indent: 0, inlines: [{ text: 'The boats go out,' }] },
      { indent: 1.5, inlines: [{ text: 'the boats ' }, { text: 'come', styles: ['italic'] }] },
    ],
  };

  it.each<[string, Block[]]>([
    [
      'rows of dots for lines left out',
      [
        {
          type: 'verse',
          lines: ['The boats go out,', '. . . . . . .', 'and none come in.'].map((text) => ({
            indent: 0,
            inlines: [{ text }],
          })),
        },
      ],
    ],
    [
      'verse, and text that goes on after it',
      [
        p({ text: 'He sang:' }),
        verse,
        verse,
        { type: 'paragraph', inlines: [{ text: 'and stopped.' }], continuation: true },
        p({ text: 'A bell rang.' }),
      ],
    ],
    [
      'pauses and ornaments',
      [
        p({ text: 'Night.' }),
        { type: 'break' },
        p({ text: 'Day.' }),
        { type: 'break', ornament: '* * *' },
        p({ text: 'Night.' }),
      ],
    ],
    [
      'inscriptions and signatures',
      [
        {
          type: 'quote',
          variant: 'inscription',
          blocks: [p({ text: 'HARBOUR', break: true }, { text: '1871' })],
        },
        {
          type: 'quote',
          blocks: [
            p({ text: 'Come soon.' }),
            { type: 'attribution', inlines: [{ text: 'yours, the pilot' }] },
          ],
        },
      ],
    ],
    [
      'lists and tables',
      [
        {
          type: 'list',
          marker: 'number',
          start: 3,
          items: [{ blocks: [p({ text: 'Oars' })] }, { blocks: [p({ text: 'Rope' })] }],
        },
        {
          type: 'table',
          headerRow: true,
          rows: [
            [[{ text: 'Boat' }], [{ text: 'Crew' }]],
            [[{ text: 'Gannet' }], []],
          ],
        },
      ],
    ],
  ])('keeps %s', (_, blocks) => {
    expect(again(...blocks)).toEqual(blocks);
  });

  it('takes long paragraphs that begin with a space for prose', () => {
    const text = `\u2003${'The tide turned. '.repeat(10).trim()}`;
    const { sections } = notionToBook({
      blocks: [
        { type: 'paragraph', paragraph: { rich_text: [{ plain_text: text }] } } as NotionBlock,
      ],
    });
    expect(sections[0]!.blocks[0]!.type).toBe('paragraph');
  });
});

/** What the comparison leaves out is what the documentation of `bookToBlocks` says is lost. */
function comparable({ meta, sections }: Book) {
  const run = ({ text, styles = [], break: end }: Inline) => {
    const kept = styles.filter((style) => style !== 'smallcaps' && style !== 'bold').sort();
    return { text: text.replaceAll('\u00a0', ' '), kept: kept.join(), end };
  };
  // Without small capitals, neighbouring runs may be alike.
  const line = (inlines: Inline[]) => {
    const out: ReturnType<typeof run>[] = [];
    for (const next of inlines.map(run)) {
      const last = out.at(-1);
      if (last && !last.end && last.kept === next.kept)
        out[out.length - 1] = { ...next, text: last.text + next.text };
      else out.push(next);
    }
    return out;
  };
  const view = (block: Block): unknown => {
    switch (block.type) {
      case 'verse':
        return block.lines.map(({ indent, inlines }) => ({ indent, words: line(inlines) }));
      case 'quote':
        return { inscription: block.variant === 'inscription', blocks: block.blocks.map(view) };
      case 'paragraph':
      case 'attribution':
        return { type: block.type, words: line(block.inlines) };
      case 'heading':
        return { level: block.level, words: line(block.inlines) };
      default:
        return block;
    }
  };
  return {
    division: meta.division,
    sections: sections.map(({ kind, label, title, blocks }) => ({
      kind,
      label,
      title: title?.replaceAll('\u00a0', ' '),
      blocks: blocks.map(view),
    })),
  };
}

const shelf = new URL('../../../books/', import.meta.url);
const books = readdirSync(shelf).filter((name) => existsSync(new URL(`${name}/book.json`, shelf)));

it.each(books)('%s is the same after a stay in Notion', (name) => {
  const original = JSON.parse(readFileSync(new URL(`${name}/book.json`, shelf), 'utf8')) as Book;
  const blocks = bookToBlocks(original);
  for (const block of blocks) {
    expect((block[block.type]!.rich_text ?? []).length).toBeLessThanOrEqual(100);
    if (block.type !== 'table' && block.type !== 'divider')
      for (const text of contents(block)) expect(text.length).toBeLessThanOrEqual(2000);
  }
  expect(comparable(read(blocks))).toEqual(comparable(original));
});
