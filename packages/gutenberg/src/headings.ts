import type { SectionKind } from '@turner/core';

const CARDINALS =
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred';
const ORDINALS =
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth thirtieth fortieth fiftieth last';
const WORD_NUMBER = `(?:${[...CARDINALS.split(' '), ...ORDINALS.split(' ')].join('|')})`;
const ROMAN = '(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,4})(?:XC|XL|L?X{0,4})(?:IX|IV|V?I{0,4})';
const NUMERAL = `(?:${ROMAN}|\\d{1,3}|${WORD_NUMBER}(?:[- ]${WORD_NUMBER})*)`;

const PART_WORDS = 'book|part|volume|vol|act';
const CHAPTER_WORDS =
  'chapter|chap|letter|canto|stave|scene|fytte|adventure|lecture|essay|night|chapitre|kapitel|capítulo|capitolo';

const LABELLED = new RegExp(
  // Transcribers do write "CHAPTERXXVII".
  `^(${PART_WORDS}|${CHAPTER_WORDS})(?:\\.?:?\\s+|(?<=CHAPTER|BOOK))(the\\s+)?(${NUMERAL})(?![\\p{L}\\p{N}])[\\s.:;,—–-]*([\\s\\S]*)$`,
  'iu',
);
const ORDINAL_FIRST = new RegExp(
  `^(?:(?:the|his|her)\\s+)?(${WORD_NUMBER})\\s+(${PART_WORDS}|${CHAPTER_WORDS})[\\s.:;,—–-]*([\\s\\S]*)$`,
  'i',
);
const NUMBERED = new RegExp(`^(${ROMAN}|\\d{1,3})(?:[.:)]|\\s*[—–-])?(?:\\s+([\\s\\S]+))?$`);

const FRONT: [RegExp, SectionKind][] = [
  [/^(dedication|dedicated to\b.*)$/i, 'dedication'],
  [/^(epigraph|motto)$/i, 'epigraph'],
  [
    /^((author.?s |editor.?s |translator.?s |publisher.?s |general |original )?(preface|foreword|introduction|introductory( note)?|advertisement|note|prefatory note)|the preface|to the reader|preface\b.*|introduction (to|by)\b.*|etymology|extracts?\b.*)$/i,
    'preface',
  ],
];
const BACK: [RegExp, SectionKind][] = [
  [
    /^(appendix|appendices|glossary|afterword|postface|notes|endnotes|footnotes|author.?s note|bibliography)\b/i,
    'appendix',
  ],
];
const STORY =
  /^(prologue|epilogue|prelude|postlude|interlude|conclusion|finale|postscript|coda|the prologue|the epilogue)\b/i;
const CONTENTS =
  /^(the |table of )?(contents|list of (illustrations|plates|figures|maps)|illustrations|contents of .*)$/i;
/** Notes about how a modern text was prepared, rather than anything in the original book. */
const TRANSCRIPTION =
  /^(\[?\s*(original )?transcri(ber|ption|ptor)\b.*|(a )?notes? (on|about) (the|this) (text|e-?text|edition|transcription)|index|errata|colophon|credits|advertisements?|other books by\b.*|(books|works|novels) by\b.*|by the same author)$/i;
export const ENDING = /^(the end|finis|fin|end|end of .*)\.?$/i;

export interface HeadingMeaning {
  type: 'part' | 'chapter' | 'number' | 'named' | 'contents' | 'transcription' | 'ending';
  /** Number as printed, with the unit it counts when that is not plainly "chapter". */
  label?: string;
  title?: string;
  /** For well-known names such as "Preface". */
  kind?: SectionKind;
  /** The first of a numbered series. */
  first?: boolean;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

export function interpretHeading(text: string): HeadingMeaning {
  const line = oneLine(text).replace(/^[“"[(]+(?=(chapter|book|part)\b)/i, '');
  const bare = line.replace(/[\s.:,;—–-]+$/, '');

  const labelled = LABELLED.exec(line);
  if (labelled) {
    const [, word = '', article, number = '', rest = ''] = labelled;
    return numbered(word, number, rest, article !== undefined);
  }
  const ordinal = ORDINAL_FIRST.exec(line);
  if (ordinal) {
    const [, number = '', word = '', rest = ''] = ordinal;
    const meaning = numbered(word, number, rest, false);
    return { ...meaning, label: `${capitalise(number)} ${capitalise(word)}` };
  }
  if (CONTENTS.test(bare)) return { type: 'contents' };
  if (TRANSCRIPTION.test(bare)) return { type: 'transcription' };
  if (ENDING.test(bare)) return { type: 'ending' };

  const number = NUMBERED.exec(line);
  if (number && isPlausibleNumber(number[1]!, number[2], line)) {
    return {
      type: 'number',
      label: number[1]!,
      ...(number[2] && { title: headingTitle(number[2]) }),
      first: /^(I|1)$/.test(number[1]!),
    };
  }

  const title = headingTitle(line);
  for (const [pattern, kind] of [...FRONT, ...BACK]) {
    if (pattern.test(bare)) return { type: 'named', title, kind };
  }
  return { type: 'named', title, ...(STORY.test(bare) && { kind: 'chapter' as const }) };
}

function numbered(word: string, number: string, rest: string, article: boolean): HeadingMeaning {
  const isPart = new RegExp(`^(${PART_WORDS})$`, 'i').test(word);
  const shown = /^[IVXLCDM]+$/i.test(number)
    ? number.toUpperCase()
    : /^\d/.test(number)
      ? number
      : titleCase(number);
  const isChapter = /^chap(ter)?$/i.test(word);
  const label =
    isChapter && !article ? shown : `${capitalise(word)} ${article ? 'the ' : ''}${shown}`;
  const title = headingTitle(rest);
  return {
    type: isPart ? 'part' : 'chapter',
    label,
    ...(title && { title }),
    first: /^(i|1|one|first)$/i.test(number),
  };
}

/** "I. A Scandal in Bohemia" is numbered; "I love my love" and "1914" are not. */
function isPlausibleNumber(number: string, title: string | undefined, line: string): boolean {
  if (title === undefined) return true;
  // Letterspaced words and initials: "D R A C U L A", "D. H. Lawrence", "C. Auguste Dupin".
  if (/^[A-Z](\.|( [A-Z])+$|$)/.test(title)) return false;
  if (!/^\S+[.:)—–-]/.test(line) && !/^\S+\s+[—–-]/.test(line)) {
    return number !== 'I' && title === title.toUpperCase();
  }
  return !(number.length === 1 && /[CDLM]/.test(number));
}

/** Drops the closing full stop printed after headings, but not that of an abbreviation. */
function headingTitle(text: string): string {
  const title = oneLine(text).replace(/(?<=\p{L}):$/u, '');
  return /[^.]\.$/.test(title) && !/(\b[A-Z]|\b(Mr|Mrs|Dr|St|etc|Esq|Co|Jr|Sr))\.$/.test(title)
    ? title.slice(0, -1)
    : title;
}

/** Text that is a heading by its wording alone, whatever its markup. */
export function looksLikeHeading(text: string, maxLength = 90): boolean {
  const line = oneLine(text);
  if (line.length > maxLength || line === '') return false;
  const { type, title } = interpretHeading(line);
  if (type === 'part' || type === 'chapter') {
    // "Part one of the plan failed." is prose; "Chapter 1. Loomings." is not.
    if (title === undefined) return true;
    const isPointed = new RegExp(`${NUMERAL}\\s*[.:;—–-]`, 'iu').test(line);
    return /^[^\p{Ll}]/u.test(title) && (isPointed || !/[a-z][.,;!?]["”]?$/.test(line));
  }
  if (type === 'number') return title === undefined && line.length > 0 && !/^\d{3}$/.test(line);
  return type === 'contents' || (type === 'transcription' && /transcri/i.test(line));
}

const SMALL_WORDS = new Set(
  'a an the and but or nor for so yet as at by in into of off on onto per to up via with from over upon de la le du des von van et'.split(
    ' ',
  ),
);

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

const STRICT_ROMAN = new RegExp(`^${ROMAN}$`);
/** English words that happen to be well-formed numerals. */
const NOT_ROMAN = new Set(['MIX', 'MI', 'DI', 'LI', 'CD', 'DIM', 'MILL']);

/** Title case for headings set in capitals. Numerals and initialisms stay as they are. */
export function titleCase(text: string): string {
  const words = text.split(/([\s—–-]+)/);
  const content = words.filter((_, i) => i % 2 === 0);
  let startsPhrase = true;
  return words
    .map((word, i) => {
      if (i % 2 === 1) {
        if (/[—–]/.test(word)) startsPhrase = true;
        return word;
      }
      const letters = word.replace(/[^\p{L}]/gu, '');
      const isFirst = startsPhrase;
      const isLast = i / 2 === content.length - 1;
      startsPhrase = /[:.!?]$/.test(word);
      if (letters === '' || !/\p{Lu}/u.test(letters)) return word;
      if (/^(\p{L}\.){2,}/u.test(word)) return word;
      if (letters.length > 1 && STRICT_ROMAN.test(letters) && !NOT_ROMAN.has(letters)) return word;
      const lower = word.toLowerCase();
      if (!isFirst && !isLast && SMALL_WORDS.has(lower.replace(/[^\p{L}]/gu, ''))) return lower;
      return lower
        .replace(/\p{L}/u, (c) => c.toUpperCase())
        .replace(
          /^([^\p{L}]*[OD]['’])(\p{L})/u,
          (_, lead: string, c: string) => lead + c.toUpperCase(),
        );
    })
    .join('');
}

/** Whether a title is set in capitals as a matter of display, allowing "JOURNAL—continued". */
export function isDisplayCaps(text: string): boolean {
  const upper = text.match(/\p{Lu}/gu)?.length ?? 0;
  const lower = text.match(/\p{Ll}/gu)?.length ?? 0;
  const words = text.split(/[^\p{L}]+/u).filter((word) => word.length > 1);
  return words.length > 0 && upper > lower && /^[^\p{L}]*\p{Lu}+(?!\p{Ll})/u.test(text);
}
