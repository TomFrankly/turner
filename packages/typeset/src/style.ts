import type { FontKey, PageMargins, TrimSize } from '@octavo/core';

/** One face of the type family. `weight` positions the `wght` axis of a variable font. */
export interface FaceSpec {
  file: string;
  weight?: number;
  /** Glyph ids to swap after shaping, for alternates that no OpenType feature reaches. */
  alternates?: Readonly<Record<number, number>>;
}

export type FaceName = 'roman' | 'italic' | 'bold' | 'boldItalic' | 'display';

export interface TypeFamily {
  name: string;
  faces: Record<FaceName, FaceSpec>;
  /** A paragraph about the typeface for the colophon. `*asterisks*` mark italics. */
  note?: string;
}

/** What a running head says: a field of the book, or fixed text. `null` prints nothing. */
export type RunningHead = 'author' | 'title' | 'part' | 'chapter' | { text: string } | null;

export interface HyphenationStyle {
  /** Fewest letters left before a hyphen. */
  minBefore: number;
  /** Fewest letters carried to the next line. */
  minAfter: number;
  /** Most lines in succession that may end in a hyphen. */
  maxConsecutive: number;
  /** Words with their permitted breaks marked by hyphens, e.g. `"ta-ble"`. */
  exceptions: string[];
}

/** Word spaces in ems. Stretch and shrink are the limits of comfort, not of possibility. */
export interface WordSpace {
  natural: number;
  stretch: number;
  shrink: number;
}

/** Everything about the look of the book. Lengths are points unless stated otherwise. */
export interface BookStyle {
  trim: TrimSize;
  /** The text block; running heads sit in the top margin. */
  margins: PageMargins;
  family: TypeFamily;
  fontSize: number;
  leading: number;
  /** Paragraph indent, in ems. */
  indent: number;
  wordSpace: WordSpace;
  /** Greatest horizontal scaling of letterforms, as a fraction. 0 turns expansion off. */
  expansion: number;
  /** Optical margin alignment, as a fraction of the built-in protrusion amounts. */
  protrusion: number;
  hyphenation: HyphenationStyle;
  runningHeads: { verso: RunningHead; recto: RunningHead };
  /** `any` starts chapters on the next page; `recto` always on a right-hand page. */
  chapterStart: 'any' | 'recto';
  /** Lines of the grid left above the first line of a chapter. */
  chapterSink: number;
  /** Depth of the initial, in lines. Below 2 there is none. */
  dropCapLines: number;
  /** Name at the foot of the title page. */
  imprint: string | null;
  /** Prints a note on the text and the type on the last printed page. */
  colophon: boolean;
}

// EB Garamond's old-style 1 is the historical one, which readers take for a small capital I:
// folio 11 looks like II. The font also has an arabic form of the same width (`one.01`).
const ROMAN_ONE = { 2284: 2314 };
const ITALIC_ONE = { 2118: 2148 };

const EB_GARAMOND: TypeFamily = {
  name: 'EB Garamond',
  faces: {
    // Slightly above regular: hot metal bit into the paper and printed heavier than its outline.
    roman: { file: 'EBGaramond-wght.ttf', weight: 425, alternates: ROMAN_ONE },
    italic: { file: 'EBGaramond-Italic-wght.ttf', weight: 425, alternates: ITALIC_ONE },
    bold: { file: 'EBGaramond-wght.ttf', weight: 650, alternates: ROMAN_ONE },
    boldItalic: { file: 'EBGaramond-Italic-wght.ttf', weight: 650, alternates: ITALIC_ONE },
    display: { file: 'EBGaramond-wght.ttf', weight: 400 },
  },
  note:
    'The text of this book is set in EB Garamond, a revival of the roman types that Claude Garamond ' +
    'cut in Paris in the sixteenth century. It takes its letterforms, and its initials, from the ' +
    'Egenolff–Berner specimen printed at Frankfurt in 1592, where Garamond’s romans appear beside ' +
    'the italics of Robert Granjon. Georg Duffner began the digital revival; Octavio Pardo ' +
    'extended it.',
};

export const defaultStyle: BookStyle = {
  trim: { width: 396, height: 594 },
  margins: { inner: 50, top: 62, outer: 64, bottom: 78 },
  family: EB_GARAMOND,
  fontSize: 11.5,
  leading: 14.7,
  indent: 1.3,
  wordSpace: { natural: 0.225, stretch: 0.11, shrink: 0.065 },
  expansion: 0.015,
  protrusion: 1,
  hyphenation: { minBefore: 2, minAfter: 3, maxConsecutive: 2, exceptions: [] },
  runningHeads: { verso: 'author', recto: 'title' },
  chapterStart: 'any',
  chapterSink: 9,
  dropCapLines: 3,
  imprint: 'Turner',
  colophon: true,
};

/** Overrides may be partial at every level except the type family's faces. */
export type StyleOverrides = {
  [K in keyof BookStyle]?: K extends
    'trim' | 'margins' | 'wordSpace' | 'hyphenation' | 'runningHeads'
    ? Partial<BookStyle[K]>
    : BookStyle[K];
};

export function resolveStyle(overrides: StyleOverrides = {}): BookStyle {
  const s = defaultStyle;
  return {
    ...s,
    ...overrides,
    trim: { ...s.trim, ...overrides.trim },
    margins: { ...s.margins, ...overrides.margins },
    wordSpace: { ...s.wordSpace, ...overrides.wordSpace },
    hyphenation: { ...s.hyphenation, ...overrides.hyphenation },
    runningHeads: { ...s.runningHeads, ...overrides.runningHeads },
  };
}

/** Measure and grid derived from a style. */
export interface PageMetrics {
  measure: number;
  /** Lines on a full page. */
  lines: number;
  /** Baseline of the first line of text. */
  firstBaseline: number;
  leading: number;
}

export function pageMetrics(style: BookStyle): PageMetrics {
  const { trim, margins, leading, fontSize } = style;
  const depth = trim.height - margins.top - margins.bottom;
  // The text block runs from the x-height region of the first line to the last baseline; 0.7 em
  // is a typical ascender height, so `margins.top` is where the first line's ascenders reach.
  const ascent = 0.7 * fontSize;
  const lines = Math.floor((depth - ascent) / leading + 1e-6) + 1;
  if (lines < 12) throw new Error(`Only ${lines} lines fit on a page; check trim and margins`);
  return {
    measure: trim.width - margins.inner - margins.outer,
    lines,
    firstBaseline: margins.top + ascent,
    leading,
  };
}

export const faceKey = (face: FaceName): FontKey => face;
