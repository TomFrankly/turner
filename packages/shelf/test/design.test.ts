import { designCover } from '@turner/cover';
import { deriveSize, isPamphlet, syntheticLibrary } from '@turner/library';
import { expect, it } from 'vitest';

it('gives paper covers to pamphlets, and to nothing else', () => {
  const books = syntheticLibrary(200).flatMap((book, i) => [
    book,
    { ...book, wordCount: 100 + i * 60 },
    { ...book, pageCount: 4 + i },
    { ...book, size: { thickness: 0.4 } },
  ]);
  for (const book of books) {
    const { design } = designCover(book, undefined, { size: deriveSize(book) });
    expect(design!.binding === 'booklet', JSON.stringify(book)).toBe(isPamphlet(book));
  }
});
