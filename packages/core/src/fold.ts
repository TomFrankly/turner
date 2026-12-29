import type { Inline } from './book.ts';

/** Stands for an inline that is kept or deleted as a whole. */
export const ATOM = '\ue000';

export const isAtom = (run: Inline): boolean => run.atom === true || run.equation !== undefined;

/** A text as one string, in which an atom is one character and a break a newline. */
export const flatText = (inlines: readonly Inline[]): string =>
  inlines.map((run) => (isAtom(run) ? ATOM : run.text) + (run.break ? '\n' : '')).join('');

export interface Folded {
  text: string;
  /** For each character of `text`, where in the original it comes from. */
  at: number[];
}

const SINGLE = /['`‘’‚′]/;
const DOUBLE = /["“”„″]/;
const DASH = /[-‐‑‒–—―]/;
const SPACE = /[^\S\n\r\v\u2028]/;

/**
 * Text without what typography changes: the shape of quotation marks, dashes and dots, and the spaces about them. The same
 * words as they were typed and as a book sets them are equal here.
 */
export function fold(source: string): Folded {
  const out: string[] = [];
  const at: number[] = [];
  let space = -1;
  const push = (text: string, index: number) => {
    for (const unit of text) {
      out.push(unit);
      at.push(index);
    }
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (SPACE.test(c) || c === '\ufeff') {
      if (space < 0) space = i;
      continue;
    }
    const isBreak = /[\n\r\v\u2028]/.test(c);
    if (isBreak && c === '\n' && source[i - 1] === '\r') continue;
    const text = isBreak
      ? '\n'
      : SINGLE.test(c)
        ? "'"
        : DOUBLE.test(c)
          ? "''"
          : DASH.test(c)
            ? '-'
            : c === '…'
              ? '...'
              : c;
    const last = out.at(-1);
    // A row of dashes is one dash.
    if (text === '-' && last === '-') {
      space = -1;
      continue;
    }
    if (space >= 0) {
      const tight = (unit: string | undefined) =>
        unit === undefined || unit === '\n' || unit === '-';
      const isPair = (last === "'" || last === '.') && text[0] === last;
      if (!tight(last) && !tight(text) && !isPair) push(' ', space);
      space = -1;
    }
    push(text, i);
  }
  return { text: out.join(''), at };
}

const wordsOfAtom = (run: Inline): string =>
  run.equation !== undefined ? `=${run.equation}` : run.text.replace(/\s+/g, ' ').trim();

/** What a mention is of. Sources give the same time in several forms, all of which begin alike. */
export function mentionKey({ mention }: Inline): string | undefined {
  if (mention?.type === 'page') return `page ${mention.id.replaceAll('-', '').toLowerCase()}`;
  const time = (text = '') => text.slice(0, 16);
  return mention && `date ${time(mention.start)} ${time(mention.end)}`;
}

export function isSameAtom(a: Inline, b: Inline): boolean {
  const [x, y] = [mentionKey(a), mentionKey(b)];
  // Books made before mentions said what they are of have only the words.
  return x !== undefined && y !== undefined ? x === y : wordsOfAtom(a) === wordsOfAtom(b);
}

/** Whether two texts say the same, whatever their styles, links and typography. */
export function sameWords(a: readonly Inline[], b: readonly Inline[]): boolean {
  if (fold(flatText(a)).text !== fold(flatText(b)).text) return false;
  const [x, y] = [a.filter(isAtom), b.filter(isAtom)];
  return x.length === y.length && x.every((run, i) => isSameAtom(run, y[i]!));
}
