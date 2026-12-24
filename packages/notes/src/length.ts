import type { Block, Inline } from '@turner/core';
import { Converter, type FlowItem } from './convert.ts';
import type { NotionBlock } from './notion.ts';
import { ENGLISH, type NoteOptions } from './options.ts';

export interface LengthEstimate {
  /** Words of text, code and tables included. */
  words: number;
  /**
   * Words of an ordinary novel that would fill the same pages, pictures and white space included. Use this as
   * `ShelfBook.wordCount`. Solid text has more words to the page than a novel with its dialogue, so for an essay
   * this is less than `words`.
   */
  proseWords: number;
  images: number;
  /** False when blocks are missing whose contents would add to the length. */
  complete: boolean;
}

/** Words in a full line of the typesetter's usual page. */
const FULL_LINE = 12.2;
/** Words of a novel for each line of the page: 280 on 31 lines. */
const LINE = 9;

const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu;

export function countWords(text: string): number {
  const dense = text.match(CJK)?.length ?? 0;
  const spaced = text.replace(CJK, ' ').match(/[\p{L}\p{N}][^\s—–]*/gu)?.length ?? 0;
  // Two characters to a word, near enough, where words are written without spaces.
  return spaced + Math.ceil(dense / 2);
}

const wordsIn = (inlines: readonly Inline[] = []): number =>
  countWords(inlines.map((run) => run.text + (run.break ? '\n' : '')).join(''));

interface Weight {
  words: number;
  prose: number;
  images: number;
}

const total = (weights: Weight[], extraLines = 0): Weight => ({
  words: weights.reduce((sum, w) => sum + w.words, 0),
  prose: weights.reduce((sum, w) => sum + w.prose, extraLines * LINE),
  images: weights.reduce((sum, w) => sum + w.images, 0),
});

/** Text of `words` words that starts on a new line, `width` of the full measure wide. */
const text = (words: number, extraLines = 0, width = 1): Weight => {
  const full = words / FULL_LINE / width;
  // The last line of a paragraph is half empty on average.
  const lines = words === 0 ? 0 : full < 0.8 ? 1 : full + 0.5;
  return { words, prose: (lines + extraLines) * LINE, images: 0 };
};

/** How much of a book a block takes up. */
export function weigh(block: Block, width = 1): Weight {
  switch (block.type) {
    case 'paragraph':
    case 'attribution':
      return text(wordsIn(block.inlines), 0, width);
    case 'heading':
      return text(wordsIn(block.inlines), 1.5, width);
    case 'quote':
    case 'callout':
      return total(
        block.blocks.map((inner) => weigh(inner, width * 0.88)),
        1,
      );
    case 'verse':
      return total(block.lines.map((line) => text(wordsIn(line.inlines), -0.5)));
    case 'list':
      return total(
        block.items.flatMap((item) => item.blocks.map((inner) => weigh(inner, width * 0.92))),
        1,
      );
    case 'code': {
      const lines = block.text.split('\n').length;
      const words = countWords(block.text) + wordsIn(block.caption);
      return { words, prose: (lines + 2) * LINE, images: 0 };
    }
    case 'table': {
      const columns = Math.max(1, ...block.rows.map((row) => row.length));
      const lines = block.rows.map((row) =>
        Math.max(1, ...row.map((cell) => (wordsIn(cell) * columns) / (FULL_LINE * 1.1))),
      );
      const words = block.rows.flat().reduce((sum, cell) => sum + wordsIn(cell), 0);
      return { words, prose: (lines.reduce((a, b) => a + b, 0) * 1.25 + 2) * LINE, images: 0 };
    }
    case 'image':
      // A photograph as wide as the text takes half a page with its caption.
      return { words: wordsIn(block.caption), prose: 16 * LINE, images: 1 };
    case 'equation':
      return { words: 0, prose: 3 * LINE, images: 0 };
    case 'break':
    case 'divider':
      return { words: 0, prose: LINE, images: 0 };
  }
}

const weighItem = (item: FlowItem): Weight =>
  weigh(item.kind === 'block' ? item.block : { type: 'heading', level: 1, inlines: item.inlines });

export const weighItems = (items: readonly FlowItem[]): Weight => total(items.map(weighItem));

/** The length of a page before it is typeset, for the size of its book on the shelf. */
export function estimateLength(
  blocks: readonly NotionBlock[],
  options: Pick<NoteOptions, 'ownContentOnly' | 'transcripts'> = {},
): LengthEstimate {
  let complete = true;
  const converter = new Converter({
    ...options,
    language: 'und', // Typographic punctuation takes time and changes no length.
    labels: ENGLISH,
    onDrop: (reason) => {
      if (reason === 'not-loaded') complete = false;
    },
  });
  const { words, prose, images } = weighItems(converter.page(blocks));
  return { words, proseWords: Math.round(prose), images, complete };
}
