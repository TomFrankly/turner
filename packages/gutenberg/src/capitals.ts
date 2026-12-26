import type { Block, Inline, Section } from '@turner/core';
import { collapseInlines, plainText } from '@turner/prose';

/** For transcriptions from before italics could be marked, in which capitals stand for them. */
export interface CapitalsForItalics {
  /** Phrases that are capitals in print too, such as the wording of a sign. */
  keep?: string[];
  /** Names that are found nowhere else in the book, and so would lose their capital. */
  names?: string[];
}

const WORD = /[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu;
/** Words of two capitals or more, with any single ones between them. */
const PHRASE =
  /(?<![\p{L}.'’])(?:[AIO] (?=\p{Lu}{2}))*(?:\p{Lu}['’]\p{Lu}+|\p{Lu}{2,}(?:['’]\p{Lu}+)*)(?:(?:,? |-)(?:[AIO]|\p{Lu}['’]\p{Lu}+|\p{Lu}{2,}(?:['’]\p{Lu}+)*)(?![\p{L}'’]))*(?![\p{L}])/gu;

export function italicsFromCapitals(sections: Section[], options: CapitalsForItalics): Section[] {
  const spelling = spellings(sections);
  for (const name of options.names ?? []) spelling.set(name.toLowerCase(), name);
  const keep = [...(options.keep ?? [])].sort((a, b) => b.length - a.length);

  const lower = (phrase: string, startsSentence: boolean) =>
    phrase.replace(WORD, (word, at: number) => {
      const known = spelling.get(word.toLowerCase().replace(/’/g, "'")) ?? word.toLowerCase();
      return at === 0 && startsSentence ? capital(known) : known;
    });

  const inlines = (runs: Inline[]): Inline[] => {
    let before = '';
    const out: Inline[] = [];
    for (const { text, break: lineBreak, ...style } of runs) {
      let at = 0;
      const kept = keep.flatMap((phrase) => {
        const from = text.indexOf(phrase);
        return from < 0 ? [] : [[from, from + phrase.length] as const];
      });
      for (const match of text.matchAll(PHRASE)) {
        const [phrase] = match;
        if (kept.some(([from, to]) => match.index < to && match.index + phrase.length > from))
          continue;
        const lead = text.slice(at, match.index);
        const startsSentence = /(^|[.!?…]["”’]?\s+|[“‘"])["“‘]*$/.test(before + lead);
        out.push(
          { ...style, text: lead },
          {
            ...style,
            text: lower(phrase, startsSentence),
            styles: [...(style.styles ?? []), 'italic'],
          },
        );
        before += lead + phrase;
        at = match.index + phrase.length;
      }
      before += text.slice(at);
      out.push({ ...style, text: text.slice(at), ...(lineBreak && { break: true }) });
    }
    return collapseInlines(out);
  };

  const block = (item: Block): Block => {
    if (item.type === 'quote') return { ...item, blocks: item.blocks.map(block) };
    if (item.type === 'paragraph') return { ...item, inlines: inlines(item.inlines) };
    if (item.type === 'verse') {
      const lines = item.lines.map((line) => ({ ...line, inlines: inlines(line.inlines) }));
      return { ...item, lines };
    }
    return item;
  };
  return sections.map((section) => ({ ...section, blocks: section.blocks.map(block) }));
}

/** Words that the rest of the book writes with a capital in the middle of a sentence, and seldom without. */
function spellings(sections: Section[]): Map<string, string> {
  const counts = new Map<string, { names: number; words: number; name: string }>();
  const read = (block: Block): void => {
    if (block.type === 'quote') block.blocks.forEach(read);
    if (block.type !== 'paragraph') return;
    const text = plainText(block.inlines);
    for (const match of text.matchAll(WORD)) {
      const [word] = match;
      const isName = /^\p{Lu}(\p{Ll}|['’]\p{Lu}?\p{Ll}|$)/u.test(word);
      if (!isName && !/^\p{Ll}/u.test(word)) continue;
      if (isName && !/[\p{L},;]\s$/u.test(text.slice(0, match.index))) continue;
      const key = word.toLowerCase().replace(/’/g, "'");
      const count = counts.get(key) ?? { names: 0, words: 0, name: word };
      if (isName) {
        count.names++;
        count.name = word;
      } else count.words++;
      counts.set(key, count);
    }
  };
  for (const section of sections) section.blocks.forEach(read);
  return new Map(
    [...counts]
      .filter(([, { names, words }]) => names > words)
      .map(([key, { name }]) => [key, name]),
  );
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
