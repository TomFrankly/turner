import { expect, it } from 'vitest';
import { parseGutenbergText } from '../src/index.ts';
import { blockText, outline } from './helpers.ts';

const SOURCE = `The Project Gutenberg EBook of Walking, by Ann Author

Title: Walking; or, The Long Way

Author: Ann Author

Release date: May 1, 1996 [eBook #99999]

Language: French

Original publication: London: Smith & Co., 1887

*** START OF THIS PROJECT GUTENBERG EBOOK WALKING ***



WALKING

by Ann Author


CONTENTS

CHAPTER I. The Gate
CHAPTER II. The Road


CHAPTER I.
The Gate

It was a fine morning, and "_nobody_," she said--not even the _dogs of
the village_--was abroad so early in the day as this.

She sang:

    The gate is shut,
      The road is long,
    And who will hear
      My morning song?

and walked on.


Later it rained, as it will in that country at any time of the year but
one, and she had no umbrella.

       *       *       *       *       *

It stopped.

[Illustration: The gate]


CHAPTER II. The Road

She went home.

THE END


*** END OF THIS PROJECT GUTENBERG EBOOK WALKING ***

Licence terms.
`;

const book = parseGutenbergText(SOURCE.replaceAll('\n', '\r\n'));

it('reads the header', () => {
  expect(book.meta).toEqual({
    title: 'Walking',
    subtitle: 'Or, The Long Way',
    author: 'Ann Author',
    language: 'fr',
    year: 1887,
    publisher: 'Smith & Co.',
    source: { name: 'gutenberg.org', id: '99999', url: 'https://www.gutenberg.org/ebooks/99999' },
  });
});

it('finds chapters and drops the contents list', () => {
  expect(outline(book)).toEqual(['chapter | I | The Gate', 'chapter | II | The Road']);
  expect(book.sections[1]!.blocks.map(blockText)).toEqual(['She went home.']);
});

it('reads italics, verse, continuations and both sorts of scene break', () => {
  const { blocks } = book.sections[0]!;
  expect(blocks.map((block) => block.type)).toEqual([
    'paragraph',
    'paragraph',
    'verse',
    'paragraph',
    'break',
    'paragraph',
    'break',
    'paragraph',
  ]);
  expect(blocks[0]).toMatchObject({
    inlines: [
      { text: 'It was a fine morning, and “' },
      { text: 'nobody', styles: ['italic'] },
      { text: ',” she said—not even the ' },
      { text: 'dogs of the village', styles: ['italic'] },
      { text: '—was abroad so early in the day as this.' },
    ],
  });
  expect(blocks[2]?.type === 'verse' && blocks[2].lines.map((line) => line.indent)).toEqual([
    0, 1, 0, 1,
  ]);
  expect(blocks[3]).toMatchObject({ continuation: true });
  expect(blocks[4]).toEqual({ type: 'break' });
  expect(blocks[6]).toEqual({ type: 'break', ornament: '* * *' });
});
