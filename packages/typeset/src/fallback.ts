import type { SystemTextItem } from '@turner/core';

/** What to ask the system for when the book's own typefaces lack a character. */
export type SystemFont = Pick<SystemTextItem, 'family' | 'bold' | 'italic'>;

/** Width of text in a system font, in ems. */
export type MeasureText = (text: string, font: SystemFont) => number;

/** The `font` property of a canvas context. */
export const cssFont = ({ family, bold, italic }: SystemFont, px: number): string =>
  `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${px}px ${family}`;

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Letters and marks that never join with others. The segmenter is slow. */
const SINGLE = /^[ -~\xa0-\xff\u2010-\u2026]*$/;

/** Characters as readers count them: an accented letter, a flag or a family is one. */
export const graphemes = (text: string): string[] =>
  SINGLE.test(text)
    ? text.split('')
    : Array.from(segmenter.segment(text), ({ segment }) => segment);

/** Han, kana and their punctuation: text without spaces that may be divided almost anywhere. */
export const IDEOGRAPH =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\u30fc\uff00-\uff65]/u;

/** Measured at a large size, so that rounding and hinting do not show. */
const PROBE = 100;
let context: Pick<CanvasRenderingContext2D, 'font' | 'measureText'> | null | undefined;
const widths = new Map<string, number>();

/** Asks the canvas. Without one, as in Node, it returns a guess that the drawing has to fit. */
export const systemTextWidth: MeasureText = (text, font) => {
  if (context === undefined) {
    if (typeof OffscreenCanvas !== 'undefined')
      context = new OffscreenCanvas(1, 1).getContext('2d');
    else if (typeof document !== 'undefined') {
      context = document.createElement('canvas').getContext('2d');
    }
    context ??= null;
  }
  if (!context) return guess(text);
  const css = cssFont(font, PROBE);
  const key = `${css}\n${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    context.font = css;
    width = context.measureText(text).width / PROBE;
    widths.set(key, width);
  }
  return width;
};

function guess(text: string): number {
  return graphemes(text).reduce((sum, cluster) => {
    if (IDEOGRAPH.test(cluster)) return sum + 1;
    return sum + (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(cluster) ? 1.2 : 0.6);
  }, 0);
}
