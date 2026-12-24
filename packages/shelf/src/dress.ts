import type { ShelfBook } from '@turner/core';
import type { JacketPalette } from '@turner/cover';
import { contrast, hash, luminance, parseHex, toHex } from './neighbours.ts';

export type BindingKind = 'cloth' | 'jacket' | 'leather';

/** How a book is bound and printed. The same book is always dressed the same way. */
export interface BookDress {
  binding: BindingKind;
  /** `accent` is the colour of the spine; the others have the meaning they have on a jacket. */
  palette: JacketPalette;
  /** Lettering is stamped in gold leaf rather than printed. */
  gilt: boolean;
  /** Picks among the designs for this binding, 0..1. */
  design: number;
  /** Small differences in wear and shade, 0..1. */
  seed: number;
}

/**
 * Colours of bookcloth, dyed goatskin and jacket papers. All are a little greyed, as inks and dyes of
 * the period are, which is what lets any of them stand beside any other.
 */
const CLOTH = [
  '#5a2a26',
  '#74382a',
  '#87552d',
  '#9a7440',
  '#66643a',
  '#45573c',
  '#26473b',
  '#23494d',
  '#2b4460',
  '#3d4c68',
  '#2b3044',
  '#4a3450',
  '#6b3344',
  '#84493b',
  '#54473a',
  '#2d2b29',
  '#8d8369',
  '#b3a582',
  '#8f9d83',
  '#7d8d92',
  '#a3613f',
  '#355e5a',
];
const JACKET = [
  '#e6dcc4',
  '#ddcba4',
  '#d3bf95',
  '#b9523a',
  '#cf9440',
  '#38646a',
  '#33496d',
  '#85a08f',
  '#a94640',
  '#e4ddcc',
  '#38352f',
  '#c39f92',
  '#5d7650',
  '#8b3f4a',
  '#6f8fa0',
  '#c77b4e',
  '#ece4d2',
  '#4a5d4b',
];
const LEATHER = [
  '#4c2819',
  '#603320',
  '#33201a',
  '#40301f',
  '#25302a',
  '#521f1f',
  '#6a4629',
  '#2a2430',
];

export const GOLD = '#d8ab5c';

export function dress(book: ShelfBook): BookDress {
  const identity = `${book.title}\n${book.author}`;
  const pick = (salt: string) => hash(salt + identity) / 2 ** 32;
  const binding = chooseBinding(book, pick('binding'));
  const swatches = binding === 'cloth' ? CLOTH : binding === 'jacket' ? JACKET : LEATHER;
  const accent = book.color
    ? (solidColor(book.color) ?? '#5a2a26')
    : swatches[Math.floor(pick('colour') * swatches.length)]!;
  return {
    binding,
    palette: paletteAround(accent, pick('ground')),
    gilt: binding === 'leather' || (binding === 'cloth' && luminance(parseHex(accent)) < 0.2),
    design: pick('design'),
    seed: pick('seed'),
  };
}

/** Artwork calls for a jacket. Otherwise old books run to leather, and later ones to jackets. */
function chooseBinding(book: ShelfBook, chance: number): BindingKind {
  if (book.coverUrl) return 'jacket';
  const year = book.year ?? 1890;
  const leather = year < 1830 ? 0.42 : year < 1890 ? 0.16 : 0.03;
  const jacket = year < 1830 ? 0.1 : year < 1890 ? 0.24 : year < 1930 ? 0.42 : 0.78;
  if (chance < leather) return 'leather';
  return chance > 1 - jacket ? 'jacket' : 'cloth';
}

/** The colours to print beside a given spine colour. */
export function paletteAround(accent: string, pick: number): JacketPalette {
  const level = luminance(parseHex(accent));
  const pale = level > 0.32;
  const grounds = ['#ece3cf', '#e6d8b9', '#efe8da', '#dfd6c0'];
  const inks = ['#2c2723', '#5b2620', '#24384a', '#2c4033'];
  const ink = inks[Math.floor(pick * inks.length)]!;
  return {
    accent,
    ground: pale ? accent : grounds[Math.floor(pick * grounds.length)]!,
    ink,
    // What is printed on the spine must stand out from it.
    paper: pale ? ink : '#f1e8d6',
    endpaper: '#ddd2ba',
  };
}

/** The better of two colours to print on a third. */
export function legible(on: string, first: string, second: string): string {
  const base = luminance(parseHex(on));
  const strength = (color: string) => contrast(luminance(parseHex(color)), base);
  return strength(first) >= Math.min(3.2, strength(second)) ? first : second;
}

let parser: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null | undefined;

/** Any CSS colour as `#rrggbb`, or undefined if it is not one. */
export function solidColor(css: string): string | undefined {
  if (/^#[0-9a-f]{6}$/i.test(css)) return css.toLowerCase();
  parser ??=
    typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  if (!parser) return undefined;
  // An invalid assignment leaves the previous value, so ask twice from different starting points.
  const resolve = (start: string) => {
    parser!.fillStyle = start;
    parser!.fillStyle = css;
    return parser!.fillStyle as string;
  };
  const color = resolve('#000000');
  if (color !== resolve('#ffffff')) return undefined;
  if (color.startsWith('#')) return color;
  const channels = /rgba?\((\d+), (\d+), (\d+)/.exec(color);
  return channels ? toHex([+channels[1]!, +channels[2]!, +channels[3]!]) : undefined;
}

/** A title short enough for a spine: without its subtitle or alternative. */
export function spineTitle(title: string): string {
  const main = title
    .replaceAll('\n', ' ')
    .split(/\s*[:;(—]\s*|,? or,? the |, or,? /i)[0]!
    .trim();
  if (main.length <= 46) return main || title;
  const cut = main.slice(0, 44);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 20)).replace(/[\s,]+(the|a|an|of|and|in|to)?$/i, '')}…`;
}

/** The part of a name by which a book is shelved; "Edith Wharton" gives "Wharton". */
export function spineName(author: string): string {
  const first = author.split(/\s*(?:;|&| and )\s*/)[0]!.trim();
  if (first.includes(',')) return first.split(',')[0]!.trim();
  const words = first.replace(/\s*\(.*\)/, '').split(/\s+/);
  const suffix = /^(jr\.?|sr\.?|[ivx]+|esq\.?)$/i;
  while (words.length > 1 && suffix.test(words.at(-1)!)) words.pop();
  const particle = words.findIndex(
    (word, i) => i > 0 && /^(van|von|de|du|le|la|di|da)$/i.test(word),
  );
  return particle > 0 ? words.slice(particle).join(' ') : words.at(-1)!;
}
