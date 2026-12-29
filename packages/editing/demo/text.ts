import type { Block, Book, ListBlock } from '@turner/core';

let count = 0;
const paragraph = (text: string): Block & { type: 'paragraph' } => ({
  type: 'paragraph',
  id: `b${++count}`,
  editable: true,
  inlines: text ? [{ text }] : [],
});
const heading = (text: string): Block => ({
  type: 'heading',
  level: 2,
  id: `b${++count}`,
  editable: true,
  inlines: [{ text }],
});
const list = (marker: ListBlock['marker'], ...texts: string[]): Block => ({
  type: 'list',
  marker,
  items: texts.map((text) => {
    const own = paragraph(text);
    return { id: own.id!, blocks: [own], ...(marker === 'todo' && { checked: false }) };
  }),
});

const PROSE = [
  'The path to the lower beds floods whenever it rains for more than a day, so I have laid planks from the gate to the water butt. They are only scaffold boards, but they will do until spring.',
  'The robin was back this morning. It sat on the handle of the fork while I was still holding the other end.',
  'Everything on the north side is three weeks behind. The rhubarb does not mind; the beans, I think, have given up.',
];

/** An invented notebook, `paragraphs` long. */
export function notebook(paragraphs = 6): Book {
  const blocks: Block[] = paragraphs
    ? [
        paragraph(PROSE[0]!),
        heading('This week'),
        list('todo', 'Mend the cold frame', 'Order onion sets', 'Ask about the ladder'),
        heading('What came up'),
        ...Array.from({ length: Math.max(0, paragraphs - 1) }, (_, i) =>
          paragraph(PROSE[(i + 1) % PROSE.length]!),
        ),
      ]
    : [paragraph('')];
  return {
    meta: { title: 'Garden Notes', author: '', language: 'en' },
    sections: [{ id: 'notes', kind: 'chapter', blocks }],
  };
}
