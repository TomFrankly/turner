import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { Book } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { parseGutenbergHtml, type BookOverrides } from '../src/index.ts';
import { sectionText, wordsOf } from './helpers.ts';

const books = new URL('../../../books/', import.meta.url);

/** How many sections of each kind a printed copy has. */
const EXPECTED: Record<string, { parts?: number; prefaces?: number; chapters: number }> = {
  'adventures-of-sherlock-holmes': { chapters: 12 },
  'age-of-innocence': { parts: 2, chapters: 34 },
  'alices-adventures-in-wonderland': { chapters: 12 },
  // Four letters come before the twenty-four chapters.
  frankenstein: { chapters: 28 },
  'importance-of-being-earnest': { prefaces: 3, chapters: 3 },
  // The first of the twelve books is in two halves, with a heading each.
  meditations: { prefaces: 1, chapters: 13 },
  'pride-and-prejudice': { prefaces: 1, chapters: 61 },
  'shakespeares-sonnets': { chapters: 154 },
  'time-machine': { chapters: 17 },
};

const tally = (words: string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
};

/** Deliberately cruder than the parser: delete the headings, then the tags. */
const wordsOfSource = (html: string): string[] =>
  wordsOf(
    html
      .slice(html.indexOf('<body'))
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<h[1-6][\s\S]*?<\/h[1-6]>/g, ' ')
      .replace(/<span class="pagenum">[\s\S]*?<\/span>/g, '')
      // A decorated initial is a picture of its letter.
      .replace(/<span class="letra">([\s\S]*?)<\/span>/g, (_, inner: string) => {
        return (/alt="([^"]*)"/.exec(inner)?.[1] ?? inner).trim();
      })
      .replace(/<\/?(i|b|em|strong|small|span|a|cite|abbr|sup)\b[^>]*>/g, '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(amp|lt|gt);/g, ' '),
  );

const slugs = readdirSync(books).filter((slug) => existsSync(new URL(`${slug}/book.json`, books)));

it('expects something of every book', () => {
  expect(slugs).toEqual(Object.keys(EXPECTED));
});

describe.each(slugs)('%s', (slug) => {
  const read = (name: string): string => readFileSync(new URL(`${slug}/${name}`, books), 'utf8');
  const html = read('source.html');
  const written = JSON.parse(read('book.json')) as Book;
  const { meta, ...options }: BookOverrides = JSON.parse(
    readFileSync(new URL(`overrides/${written.meta.source!.id}.json`, books), 'utf8'),
  );
  const dropped: string[] = [];
  const book = parseGutenbergHtml(html, meta, {
    ...options,
    onDrop: (_, text) => dropped.push(text),
  });
  const kept = book.sections.map(sectionText).join('\n');

  it('is what the parser makes of its source', () => {
    expect(written).toEqual(JSON.parse(JSON.stringify(book)));
  });

  it('has the chapters it should', () => {
    const { parts = 0, prefaces = 0, chapters } = EXPECTED[slug]!;
    const count = (kind: string) => book.sections.filter((s) => s.kind === kind).length;
    expect([count('part'), count('preface'), count('chapter')]).toEqual([
      parts,
      prefaces,
      chapters,
    ]);
    expect(book.sections).toHaveLength(parts + prefaces + chapters);
    const empty = book.sections.filter((s) => s.blocks.length === 0 && s.kind !== 'part');
    expect(empty).toEqual([]);
  });

  it('has every word of the source, but for those reported as left out', () => {
    const found = tally(wordsOf(`${kept}\n${dropped.join('\n')}`));
    const lost = [...tally(wordsOfSource(html))].filter(([w, n]) => n > (found.get(w) ?? 0));
    expect(lost).toEqual([]);
  });

  it('carries nothing of the licence or its trademark', () => {
    expect(
      kept.match(/gutenberg|\be-?books?\b|trademark|electronic work|\*\*\*/i)?.[0],
    ).toBeUndefined();
  });
});
