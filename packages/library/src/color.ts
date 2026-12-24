import type { ShelfBook } from '@turner/core';
import { between, chance, weighted } from './hash.ts';
import { authorIdentity, bookIdentity } from './names.ts';

/** Book cloth: aged, muted, and close enough in value to sit together. `weight` is how often each is used. */
export const CLOTHS: readonly { name: string; color: string; weight: number }[] = [
  { name: 'navy', color: '#26344a', weight: 10 },
  { name: 'bottle green', color: '#2d4437', weight: 10 },
  { name: 'oxblood', color: '#5e2a2a', weight: 10 },
  { name: 'dark brown', color: '#4a3529', weight: 8 },
  { name: 'madder', color: '#7c3b33', weight: 7 },
  { name: 'olive', color: '#5a5a3c', weight: 7 },
  { name: 'slate', color: '#4c5a66', weight: 7 },
  { name: 'buckram', color: '#a58d64', weight: 7 },
  { name: 'black', color: '#2a2826', weight: 6 },
  { name: 'teal', color: '#2f5358', weight: 6 },
  { name: 'russet', color: '#8a5233', weight: 6 },
  { name: 'linen', color: '#bcab8a', weight: 5 },
  { name: 'sage', color: '#7a8468', weight: 4 },
  { name: 'plum', color: '#4d3242', weight: 4 },
  { name: 'ochre', color: '#a47a35', weight: 3 },
  { name: 'dusty blue', color: '#6b8091', weight: 3 },
];

/** The book's own colour, or a cloth chosen for it. Always the same for the same book. */
export function deriveColor(book: ShelfBook): string {
  if (book.color && parseColor(book.color)) return book.color;
  const author = authorIdentity(book.author);
  // As with formats, some authors are bound as a set. The two choices are independent on purpose.
  const uniform = author !== '' && author !== 'anonymous' && chance(`${author}#livery`) < 0.35;
  const key = uniform ? author : bookIdentity(book);
  const cloth = weighted(CLOTHS, (c) => c.weight, chance(`${key}#cloth`));
  // No two dye lots are the same.
  const shade = between(`${bookIdentity(book)}#dye`, 0.94, 1.06);
  return toHex(parseColor(cloth.color)!.map((c) => c * shade));
}

const toHex = (rgb: number[]): string =>
  `#${rgb
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

const NAMED: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  red: '#ff0000',
  maroon: '#800000',
  crimson: '#dc143c',
  brown: '#a52a2a',
  tan: '#d2b48c',
  beige: '#f5f5dc',
  ivory: '#fffff0',
  orange: '#ffa500',
  gold: '#ffd700',
  yellow: '#ffff00',
  olive: '#808000',
  green: '#008000',
  darkgreen: '#006400',
  teal: '#008080',
  cyan: '#00ffff',
  blue: '#0000ff',
  navy: '#000080',
  indigo: '#4b0082',
  purple: '#800080',
  violet: '#ee82ee',
  pink: '#ffc0cb',
};

/** Red, green and blue from 0 to 255, for the common ways of writing a CSS colour. */
export function parseColor(css: string): [number, number, number] | undefined {
  const text = css.trim().toLowerCase();
  const hex = /^#([\da-f]{3,8})$/.exec(NAMED[text] ?? text)?.[1];
  if (hex && hex.length !== 5 && hex.length !== 7) {
    const size = hex.length < 6 ? 1 : 2;
    const at = (i: number) => parseInt(hex.slice(i * size, (i + 1) * size).repeat(3 - size), 16);
    return [at(0), at(1), at(2)];
  }
  const call = /^(rgb|hsl)a?\(([^)]+)\)$/.exec(text);
  if (!call) return undefined;
  const parts = call[2]!.split(/[\s,/]+/).filter(Boolean);
  const [a, b, c] = parts.map(parseFloat);
  if (parts.length < 3 || ![a, b, c].every(Number.isFinite)) return undefined;
  if (call[1] === 'rgb') {
    const scale = (i: number) => (parts[i]!.endsWith('%') ? 2.55 : 1);
    return [a! * scale(0), b! * scale(1), c! * scale(2)];
  }
  const [s, l] = [b! / 100, c! / 100];
  const channel = (n: number) => {
    const k = (n + (((a! % 360) + 360) % 360) / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [channel(0), channel(8), channel(4)];
}

/** Orders colours as a rainbow shelf does: by hue, dark to light within a hue, neutrals at the end. */
export function colorRank(css: string): number {
  const [r, g, b] = (parseColor(css) ?? [128, 128, 128]).map((c) => c / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  const lightness = (max + Math.min(r, g, b)) / 2;
  if (spread < 0.05) return 1000 + lightness;
  const hue =
    max === r
      ? ((g - b) / spread + 6) % 6
      : max === g
        ? (b - r) / spread + 2
        : (r - g) / spread + 4;
  // Twelve bands, turned so that crimson and scarlet fall in the same one.
  return Math.floor((hue * 2 + 0.5) % 12) + lightness;
}
