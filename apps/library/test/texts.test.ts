import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Block, ShelfBook } from '@turner/core';
import { NOTES, readNotes } from '../../../scripts/notes.ts';

const repository = new URL('../../../', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, repository), 'utf8'));

describe('the classics', () => {
  const { books } = json('books/library.json') as { books: ShelfBook[] };

  it('have each its own name, and a text where one is promised', () => {
    expect(new Set(books.map(({ id }) => id)).size).toBe(books.length);
    const manifests = books.flatMap(({ id, text }) =>
      text?.kind === 'manifest' ? [[id, text.url] as const] : [],
    );
    expect(manifests.map(([id]) => `${id}.json`).sort()).toEqual(
      readdirSync(new URL('library/', repository)).sort(),
    );
    for (const [id, url] of manifests) {
      const manifest = json(`books/${url}`);
      expect(manifest.id).toBe(id);
      expect(existsSync(new URL(`library/${manifest.book}`, repository))).toBe(true);
      expect(books.find((book) => book.id === id)!.pageCount).toBe(manifest.pages);
    }
  });
});

describe('the notes', async () => {
  const dropped: string[] = [];
  const notes = await readNotes((reason, text) => dropped.push(`${reason}: ${text}`));
  const pictures = (blocks: Block[]): string[] =>
    blocks.flatMap((block) =>
      block.type === 'image' ? [block.src] : 'blocks' in block ? pictures(block.blocks) : [],
    );

  it('become books with nothing left out', () => {
    expect(notes.length).toBeGreaterThanOrEqual(7);
    expect(dropped).toEqual([]);
    for (const { entry, book } of notes) {
      expect(book.sections.flatMap(({ blocks }) => blocks).length, entry.id).toBeGreaterThan(0);
      expect(entry).toMatchObject({
        title: expect.stringMatching(/./),
        category: expect.any(String),
        date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
        icon: { emoji: expect.any(String) },
      });
    }
  });

  it('have the pictures they show, and no others, with nothing hidden in them', () => {
    const shown = notes.flatMap(({ entry, book }) => [
      ...(entry.coverUrl ? [entry.coverUrl] : []),
      ...book.sections.flatMap(({ blocks }) => pictures(blocks)),
    ]);
    const files = readdirSync(`${NOTES}/images`).map((name) => `images/${name}`);
    expect([...new Set(shown)].sort()).toEqual(files.sort());
    for (const file of files) {
      const bytes = readFileSync(`${NOTES}/${file}`).toString('latin1');
      expect(bytes, file).not.toMatch(/EXIF|XMP |ICCP/);
    }
  });

  it('do not share a name with a classic, since links go by it', () => {
    const { books } = json('books/library.json') as { books: ShelfBook[] };
    const taken = new Set(books.map(({ id }) => id));
    expect(notes.filter(({ entry }) => taken.has(entry.id))).toEqual([]);
  });
});
