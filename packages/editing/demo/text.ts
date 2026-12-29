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
    return {
      id: own.id!,
      movable: true,
      blocks: [own],
      ...(marker === 'todo' && { checked: false }),
    };
  }),
});

const PROSE = [
  'The path to the lower beds floods whenever it rains for more than a day, so I have laid planks from the gate to the water butt. They are only scaffold boards, but they will do until spring.',
  'The robin was back this morning. It sat on the handle of the fork while I was still holding the other end.',
  'Everything on the north side is three weeks behind. The rhubarb does not mind; the beans, I think, have given up.',
];

function sketch(): string {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [600, 260];
  const pen = canvas.getContext('2d')!;
  pen.strokeStyle = '#3f6d63';
  pen.lineWidth = 4;
  pen.stroke(
    new Path2D(
      'M20 230H580M90 230C110 150 60 120 90 60M90 150c40-10 50-40 50-60M90 120C50 110 40 80 40 60M300 230V70M300 140c50 0 60-30 60-60M300 170c-50 0-60-30-60-60M480 230c0-90 30-90 20-160',
    ),
  );
  return canvas.toDataURL();
}

/** Everything that can be written besides text. */
const parts = (rows: number): Block[] => [
  heading('Sowing'),
  {
    type: 'table',
    id: 'table',
    headerRow: true,
    rows: [
      ['Plant', 'Sown', 'Where'],
      ['Broad beans', 'February', 'North bed'],
      ['Sorrel', 'March', 'By the gate'],
      ...Array.from({ length: rows }, (_, i) => [`Lettuce, row ${i + 1}`, 'April', 'Frame']),
    ].map((row) => row.map((text) => [{ text }])),
    rowSources: Array.from({ length: rows + 3 }, (_, i) => ({ id: `row${i}`, editable: true })),
  },
  {
    type: 'callout',
    id: 'note',
    icon: '\u2191',
    blocks: [{ ...paragraph('Water often'), id: 'note' }],
  },
  {
    type: 'code',
    id: 'code',
    language: 'javascript',
    text: [
      'const beds = 4;',
      ...Array.from({ length: rows }, (_, i) => `sow(beds, ${i + 1});`),
      '',
      'water(beds);',
    ].join('\n'),
    editable: true,
    captionEditable: true,
  },
  {
    type: 'image',
    id: 'sketch',
    src: sketch(),
    width: 600,
    height: 260,
    removable: 'sketch',
    captionEditable: true,
  },
  list('bullet', 'Rake', 'Hoe', 'Twine'),
];

/** An invented notebook, `paragraphs` long. `rows` of a table and of code are added to what every note can have. */
export function notebook(paragraphs = 6, rows?: number): Book {
  const text: Block[] = paragraphs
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
  const blocks = rows === undefined ? text : [...parts(rows), ...text];
  return {
    ...(rows !== undefined && { writing: { title: [{ text: 'Garden Notes' }] } }),
    meta: { title: 'Garden Notes', author: '', language: 'en' },
    sections: [{ id: 'notes', kind: 'chapter', blocks }],
  };
}
