import type { Block, Book, Inline } from '@turner/core';

/** Gives every block an id, as notes from a source that can be written to have. */
export function identified(book: Book): Book {
  let count = 0;
  const walk = (blocks: Block[]): Block[] =>
    blocks.map((block) => {
      const id = `b${count++}`;
      if (block.type === 'quote' || block.type === 'callout')
        return { ...block, id, blocks: walk(block.blocks) };
      if (block.type === 'list') {
        const items = block.items.map((item) => ({
          ...item,
          id: `b${count++}`,
          blocks: walk(item.blocks),
        }));
        return { ...block, items };
      }
      return { ...block, id };
    });
  return { ...book, sections: book.sections.map((s) => ({ ...s, blocks: walk(s.blocks) })) };
}

export const textOf = (inlines: readonly Inline[]): string =>
  inlines.map((inline) => inline.text + (inline.break ? '\n' : '')).join('');

/** The text of every block that has some, by id. */
export function texts(book: Book): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (blocks: readonly Block[]): void => {
    for (const block of blocks) {
      if (block.type === 'quote' || block.type === 'callout') walk(block.blocks);
      else if (block.type === 'list') block.items.forEach((item) => walk(item.blocks));
      else if (block.id === undefined) continue;
      else if (block.type === 'code') found.set(block.id, block.text);
      else if ('inlines' in block) found.set(block.id, textOf(block.inlines));
      else if (block.type === 'verse')
        found.set(block.id, block.lines.map((l) => textOf(l.inlines)).join('\n'));
    }
  };
  for (const { blocks } of book.sections) walk(blocks);
  return found;
}

/** Changes the text of one block, keeping the styles of the inline that it falls in. */
export function edited(book: Book, id: string, change: (inlines: Inline[]) => Inline[]): Book {
  const walk = (blocks: Block[]): Block[] =>
    blocks.map((block): Block => {
      if (block.type === 'quote' || block.type === 'callout')
        return { ...block, blocks: walk(block.blocks) };
      if (block.type === 'list')
        return { ...block, items: block.items.map((i) => ({ ...i, blocks: walk(i.blocks) })) };
      if (block.id !== id || !('inlines' in block)) return block;
      return { ...block, inlines: change(block.inlines) };
    });
  return { ...book, sections: book.sections.map((s) => ({ ...s, blocks: walk(s.blocks) })) };
}

/** A note of paragraphs alone, `words` long. */
export function longNote(words: number, seed = 1): Book {
  const vocabulary =
    'the tide clock on harbour office wall gains fifty minutes every week because its lunar train was mended with a wheel that has two teeth too many and nobody who climbed up to wind it ever thought of counting them until a surveyor came in spring to measure the quay'.split(
      ' ',
    );
  let state = seed;
  const next = (n: number): number => (state = (state * 48271) % 2147483647) % n;
  const blocks: Block[] = [];
  for (let left = words; left > 0;) {
    const length = Math.min(left, 20 + next(70));
    left -= length;
    const text = Array.from({ length }, () => vocabulary[next(vocabulary.length)]).join(' ');
    blocks.push({ type: 'paragraph', inlines: [{ text: `${text}.` }] });
  }
  return identified({
    meta: { title: 'A Long Note', author: 'The Harbour Trust', language: 'en' },
    sections: [{ id: 'note', kind: 'chapter', title: 'A Long Note', blocks }],
  });
}
