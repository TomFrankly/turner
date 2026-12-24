import type { HyphenationStyle } from './style.ts';

type Hyphenate = (
  text: string,
  options: { hyphenChar: string; minWordLength: number; exceptions: string[] },
) => string;

// Spelled out because bundlers can only follow literal import specifiers.
const PATTERNS: Record<string, () => Promise<{ default: { hyphenateSync: Hyphenate } }>> = {
  'en-us': () => import('hyphen/en-us'),
  'en-gb': () => import('hyphen/en-gb'),
  de: () => import('hyphen/de'),
  es: () => import('hyphen/es'),
  fr: () => import('hyphen/fr'),
  it: () => import('hyphen/it'),
  la: () => import('hyphen/la'),
  nl: () => import('hyphen/nl'),
  pt: () => import('hyphen/pt'),
  ru: () => import('hyphen/ru'),
  sv: () => import('hyphen/sv'),
  da: () => import('hyphen/da'),
  fi: () => import('hyphen/fi'),
  pl: () => import('hyphen/pl'),
};

/** The pattern set for a BCP 47 tag, or undefined when there is none. */
export function patternLanguage(tag: string): string | undefined {
  const lower = tag.toLowerCase();
  if (lower in PATTERNS) return lower;
  const base = lower.split('-')[0]!;
  if (base === 'en') return /-(gb|au|nz|ie|in|za)\b/.test(lower) ? 'en-gb' : 'en-us';
  return base in PATTERNS ? base : undefined;
}

/** Longer runs of letters are data, not words, and take the patterns ever longer to search. */
const LONGEST_WORD = 100;

const SHY = '\u00ad';

/** Finds the places where a word may be divided (Liang's algorithm with TeX patterns). */
export class Hyphenator {
  readonly #hyphenate: Hyphenate | undefined;
  readonly #style: HyphenationStyle;
  readonly #cache = new Map<string, readonly number[]>();

  private constructor(hyphenate: Hyphenate | undefined, style: HyphenationStyle) {
    this.#hyphenate = hyphenate;
    this.#style = style;
  }

  static async load(language: string, style: HyphenationStyle): Promise<Hyphenator> {
    const key = patternLanguage(language);
    const module = key ? await PATTERNS[key]!() : undefined;
    return new Hyphenator(module?.default.hyphenateSync, style);
  }

  /** Offsets into `word` (letters only) before which a hyphen may be inserted. */
  points(word: string): readonly number[] {
    const { minBefore, minAfter, exceptions } = this.#style;
    if (!this.#hyphenate || word.length < Math.max(5, minBefore + minAfter)) return [];
    if (word.length > LONGEST_WORD) return [];
    let points = this.#cache.get(word);
    if (!points) {
      const marked = this.#hyphenate(word, { hyphenChar: SHY, minWordLength: 5, exceptions });
      const found: number[] = [];
      let offset = 0;
      for (const char of marked) {
        if (char !== SHY) offset += char.length;
        else if (offset >= minBefore && word.length - offset >= minAfter) found.push(offset);
      }
      this.#cache.set(word, (points = found));
    }
    return points;
  }
}
