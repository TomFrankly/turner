import type { Block, Book, Inline } from '@octavo/core';

const p = (text: string): Block => ({ type: 'paragraph', inlines: [{ text }] });
const rich = (...inlines: Inline[]): Block => ({ type: 'paragraph', inlines });

const LOREM =
  'The lamps were lit when they came down to the long room above the harbour, and the tide, which ' +
  'had been turning since noon, stood at the foot of the steps—black, unhurried, and very nearly ' +
  'still. Nobody spoke of the letter. It lay where Mrs. Hallam had put it, between the candlesticks ' +
  'and the well-thumbed almanack, and each of them, in passing, contrived to look at something else. ';

/** Paragraphs of varied length; identical ones would give the paginator nothing to choose from. */
const filler = (count: number): Block[] =>
  Array.from({ length: count }, (_, i) =>
    p(
      LOREM.repeat(2)
        .slice(0, 180 + ((i * 137) % 400))
        .replace(/\W*\s\S*$/, '.'),
    ),
  );

/** Exercises every construct of the book model. */
export const fixture: Book = {
  meta: {
    title: 'The Harbour Letters',
    subtitle: 'A Specimen of Difficult Matter',
    author: 'A. N. Other',
    language: 'en',
    year: 1901,
  },
  sections: [
    {
      id: 'dedication',
      kind: 'dedication',
      blocks: [rich({ text: 'To the compositors', break: true }, { text: 'of all nations' })],
    },
    {
      id: 'epigraph',
      kind: 'epigraph',
      blocks: [
        {
          type: 'verse',
          lines: [{ indent: 0, inlines: [{ text: 'They also serve who only stand and wait.' }] }],
        },
        { type: 'attribution', inlines: [{ text: 'Milton' }] },
      ],
    },
    {
      id: 'preface',
      kind: 'preface',
      title: 'Preface',
      blocks: [p(LOREM.repeat(3).trim()), p(LOREM.trim())],
    },
    {
      id: 'c1',
      kind: 'chapter',
      label: 'I',
      title: 'In Which a Letter Is Delivered to the Wrong House, and Kept',
      blocks: [
        p('“Well?”'),
        p('She waited.'),
        p(LOREM.trim()),
        {
          type: 'quote',
          variant: 'letter',
          blocks: [
            { type: 'attribution', inlines: [{ text: 'The Quay, 4 March 1871' }] },
            rich({ text: 'My dear Sir,' }),
            p(LOREM.trim()),
            p('I remain, whatever you may hear to the contrary,'),
            { type: 'attribution', inlines: [{ text: 'E. Hallam', styles: ['smallcaps'] }] },
          ],
        },
        {
          type: 'paragraph',
          continuation: true,
          inlines: [{ text: 'and that was all. ' + LOREM.trim() }],
        },
        { type: 'break' },
        rich(
          { text: 'He read ' },
          { text: 'The Tempest', styles: ['italic'] },
          { text: ' aloud, and the ' },
          { text: '3', styles: [] },
          { text: 'rd', styles: ['superscript'] },
          { text: ' act twice. ' + LOREM.trim() },
        ),
        {
          type: 'verse',
          lines: [
            { indent: 0, inlines: [{ text: 'Full fathom five thy father lies;' }] },
            { indent: 1, inlines: [{ text: 'Of his bones are coral made;' }] },
            { indent: 0, inlines: [{ text: 'Those are pearls that were his eyes:' }] },
            { indent: 1, inlines: [{ text: 'Nothing of him that doth fade' }] },
          ],
        },
        ...filler(8),
        { type: 'break', ornament: '* * *' },
        ...filler(9),
        { type: 'heading', level: 2, inlines: [{ text: 'A Second Beginning' }] },
        {
          type: 'quote',
          variant: 'inscription',
          blocks: [rich({ text: 'Agatha Hallam', break: true }, { text: 'Rooms by the Week' })],
        },
        p(LOREM.trim()),
      ],
    },
    ...[
      'As he rose, the bell rang.',
      'Little else was said. ' + LOREM,
      '“‘Tell him,’ she said. ' + LOREM,
      'Why not? ' + LOREM,
      'Judge for yourself. ' + LOREM,
      'I had not slept. ' + LOREM,
      'Quite so. ' + LOREM,
      'The end. ' + LOREM,
      '1871 opened badly. ' + LOREM,
    ].map((text, i) => ({
      id: `c${i + 2}`,
      kind: 'chapter' as const,
      label: ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][i]!,
      title: `Chapter Title ${i + 2}`,
      blocks: [p(text.trim()), ...filler(4 + i)],
    })),
  ],
};
