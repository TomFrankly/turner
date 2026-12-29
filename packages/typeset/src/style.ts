import type { FontKey, PageMargins, TrimSize } from '@turner/core';
import type { PageInk } from './ink.ts';
import type { Paper } from './paper.ts';

/** One face of the type family. `weight` positions the `wght` axis of a variable font. */
export interface FaceSpec {
  file: string;
  weight?: number;
  /** Enlarges the design, so that faces drawn small on their body look as large as others at one size. */
  scale?: number;
  /** Glyph ids to swap after shaping, for alternates that no OpenType feature reaches. */
  alternates?: Readonly<Record<number, number>>;
}

export type FaceName = 'roman' | 'italic' | 'bold' | 'boldItalic' | 'display' | 'mono';

export interface TypeFamily {
  name: string;
  faces: Record<FaceName, FaceSpec>;
  /** Kind of system font that goes with it, for characters it lacks. */
  generic: 'serif' | 'sans-serif';
  /**
   * Handwriting has one face. Emphasis is underlined, twice if it is strong, and there are neither small
   * capitals nor letterspacing.
   */
  hand?: boolean;
  /** Space between words that suits it, in ems, if other than that of the style. */
  wordSpace?: number;
  /** A paragraph about the typeface for the colophon. `*asterisks*` mark italics. */
  note?: string;
}

/** What a running head says: a field of the book, or fixed text. `null` prints nothing. */
export type RunningHead = 'author' | 'title' | 'part' | 'chapter' | { text: string } | null;

export interface HyphenationStyle {
  enabled: boolean;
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
  /** Size of running heads and folios; that of the text when null. */
  headSize: number | null;
  /** `auto` justifies unless the lines are too short to be justified well. */
  align: 'auto' | 'justify' | 'left';
  /** Paragraph indent, in ems. */
  indent: number;
  wordSpace: WordSpace;
  /** Greatest horizontal scaling of letterforms, as a fraction. 0 turns expansion off. */
  expansion: number;
  /** Optical margin alignment, as a fraction of the built-in protrusion amounts. */
  protrusion: number;
  hyphenation: HyphenationStyle;
  /**
   * `optimal` weighs every way to divide a paragraph into lines and a chapter into pages. `steady` fills
   * line after line and page after page, as a hand does, so that adding text never moves what is before it.
   */
  flow: 'optimal' | 'steady';
  runningHeads: { verso: RunningHead; recto: RunningHead };
  /** Colours that belong to the writing, such as blue-black for a pen. */
  ink: Partial<PageInk>;
  /** Lines or dots printed on the paper for the text to stand on. */
  paper: Paper;
  /** `any` starts chapters on the next page; `recto` always on a right-hand page. */
  chapterStart: 'any' | 'recto';
  /** Lines of the grid left above the first line of a chapter. */
  chapterSink: number;
  /** Depth of the initial, in lines. Below 2 there is none. */
  dropCapLines: number;
  /** Name at the foot of the title page. */
  imprint: string | null;
  /**
   * `full` is what a novel has: half-title, title, copyright page, contents. `slim` suits a few pages
   * of notes: a title page, and contents only for several sections. `auto` goes by the length.
   */
  frontMatter: 'auto' | 'full' | 'slim';
  /** Overrides what `frontMatter` decides about the contents. */
  contents: 'auto' | boolean;
  /** A note on the text and the type on the last printed page. `auto` leaves it out of slim books. */
  colophon: 'auto' | boolean;
  /** A book is given blank leaves at the end until it has this many, so that it can be bound. */
  minLeaves: number;
}

// EB Garamond's old-style 1 is the historical one, which readers take for a small capital I:
// folio 11 looks like II. The font also has an arabic form of the same width (`one.01`).
const ROMAN_ONE = { 2284: 2314 };
const ITALIC_ONE = { 2118: 2148 };

const MONO: FaceSpec = { file: 'IBMPlexMono-Regular.ttf' };

export const EB_GARAMOND: TypeFamily = {
  name: 'EB Garamond',
  generic: 'serif',
  faces: {
    // Slightly above regular: hot metal bit into the paper and printed heavier than its outline.
    roman: { file: 'EBGaramond-wght.ttf', weight: 425, alternates: ROMAN_ONE },
    italic: { file: 'EBGaramond-Italic-wght.ttf', weight: 425, alternates: ITALIC_ONE },
    bold: { file: 'EBGaramond-wght.ttf', weight: 650, alternates: ROMAN_ONE },
    boldItalic: { file: 'EBGaramond-Italic-wght.ttf', weight: 650, alternates: ITALIC_ONE },
    display: { file: 'EBGaramond-wght.ttf', weight: 400 },
    mono: MONO,
  },
  note:
    'The text of this book is set in EB Garamond, a revival of the roman types that Claude Garamond ' +
    'cut in Paris in the sixteenth century. It takes its letterforms, and its initials, from the ' +
    'Egenolff–Berner specimen printed at Frankfurt in 1592, where Garamond’s romans appear beside ' +
    'the italics of Robert Granjon. Georg Duffner began the digital revival; Octavio Pardo ' +
    'extended it.',
};

/** Drawn for long reading on screens: low contrast, firm serifs, a large x-height. */
export const LITERATA: TypeFamily = {
  name: 'Literata',
  generic: 'serif',
  faces: {
    roman: { file: 'Literata-wght.ttf', weight: 400 },
    italic: { file: 'Literata-Italic-wght.ttf', weight: 400 },
    bold: { file: 'Literata-wght.ttf', weight: 700 },
    boldItalic: { file: 'Literata-Italic-wght.ttf', weight: 700 },
    display: { file: 'Literata-wght.ttf', weight: 380 },
    mono: MONO,
  },
  note:
    'The text of this book is set in Literata, a sturdy roman with little contrast between thick ' +
    'and thin. TypeTogether designed it for long reading on screens; Veronika Burian, José ' +
    'Scaglione and their colleagues drew on old-style and Scotch romans.',
};

/** A sans-serif with the proportions of a book roman. */
export const SOURCE_SANS: TypeFamily = {
  name: 'Source Sans 3',
  generic: 'sans-serif',
  faces: {
    roman: { file: 'SourceSans3-wght.ttf', weight: 400 },
    italic: { file: 'SourceSans3-Italic-wght.ttf', weight: 400 },
    bold: { file: 'SourceSans3-wght.ttf', weight: 650 },
    boldItalic: { file: 'SourceSans3-Italic-wght.ttf', weight: 650 },
    display: { file: 'SourceSans3-wght.ttf', weight: 360 },
    mono: MONO,
  },
  note:
    'The text of this book is set in Source Sans, drawn by Paul D. Hunt for Adobe after the ' +
    'American gothics of the early twentieth century, with the open forms of a humanist hand.',
};

/** Made for readers with low vision: letters that are easily confused are drawn unlike each other. */
export const ATKINSON_HYPERLEGIBLE: TypeFamily = {
  name: 'Atkinson Hyperlegible Next',
  generic: 'sans-serif',
  faces: {
    roman: { file: 'AtkinsonHyperlegibleNext-wght.ttf', weight: 400 },
    italic: { file: 'AtkinsonHyperlegibleNext-Italic-wght.ttf', weight: 400 },
    bold: { file: 'AtkinsonHyperlegibleNext-wght.ttf', weight: 700 },
    boldItalic: { file: 'AtkinsonHyperlegibleNext-Italic-wght.ttf', weight: 700 },
    display: { file: 'AtkinsonHyperlegibleNext-wght.ttf', weight: 400 },
    mono: MONO,
  },
  note:
    'The text of this book is set in Atkinson Hyperlegible Next, made with the Braille Institute ' +
    'for readers with low vision. Letters that are easily taken for one another are drawn to differ.',
};

/** What makes the x-height of a hand 0.43 em. */
interface Hand {
  name: string;
  file: string;
  scale: number;
  wordSpace?: number;
  /** Weights for text and for strong emphasis, if the font has them. */
  weights?: [text: number, strong: number];
  note?: string;
}

export function handwriting({ name, file, scale, wordSpace, weights, note }: Hand): TypeFamily {
  const face: FaceSpec = weights ? { file, scale, weight: weights[0] } : { file, scale };
  const strong: FaceSpec = weights ? { ...face, weight: weights[1] } : face;
  return {
    name,
    generic: 'sans-serif',
    hand: true,
    faces: {
      roman: face,
      italic: face,
      bold: strong,
      boldItalic: strong,
      display: face,
      mono: MONO,
    },
    ...(wordSpace ? { wordSpace } : {}),
    ...(note ? { note } : {}),
  };
}

export const PATRICK_HAND = handwriting({
  name: 'Patrick Hand',
  file: 'PatrickHand-Regular.ttf',
  scale: 0.94,
  note: 'This book is written in Patrick Hand, the tidy everyday print of its designer, Patrick Wagesreiter.',
});

/** Several forms of many letters take turns within a word. */
export const MYNERVE = handwriting({
  name: 'Mynerve',
  file: 'Mynerve-Regular.ttf',
  scale: 0.98,
  note:
    'This book is written in Mynerve, drawn by Carolina Short after her own quick print. Letters that ' +
    'repeat within a word take different forms.',
});

export const CAVEAT = handwriting({
  name: 'Caveat',
  file: 'Caveat-wght.ttf',
  scale: 1.14,
  weights: [430, 700],
  note:
    'This book is written in Caveat, a brisk hand by Pablo Impallari. Its letters change with those ' +
    'that stand beside them.',
});

export const CEDARVILLE = handwriting({
  name: 'Cedarville Cursive',
  file: 'CedarvilleCursive-Regular.ttf',
  scale: 1.1,
  wordSpace: 0.4,
  note: 'This book is written in Cedarville Cursive, a joined hand by Kimberly Geswein.',
});

export const LA_BELLE_AURORE = handwriting({
  name: 'La Belle Aurore',
  file: 'LaBelleAurore-Regular.ttf',
  scale: 1.13,
  wordSpace: 0.4,
  note: 'This book is written in La Belle Aurore, which Kimberly Geswein drew in the manner of old letters.',
});

export const MANSALVA = handwriting({
  name: 'Mansalva',
  file: 'Mansalva-Regular.ttf',
  scale: 1.02,
  note: 'This book is written in Mansalva, drawn by Carolina Short with a felt pen.',
});

export const defaultStyle: BookStyle = {
  trim: { width: 396, height: 594 },
  margins: { inner: 50, top: 62, outer: 64, bottom: 78 },
  family: EB_GARAMOND,
  fontSize: 11.5,
  leading: 14.7,
  headSize: null,
  align: 'auto',
  indent: 1.3,
  wordSpace: { natural: 0.225, stretch: 0.11, shrink: 0.065 },
  expansion: 0.015,
  protrusion: 1,
  hyphenation: { enabled: true, minBefore: 2, minAfter: 3, maxConsecutive: 2, exceptions: [] },
  flow: 'optimal',
  runningHeads: { verso: 'author', recto: 'title' },
  ink: {},
  paper: 'plain',
  chapterStart: 'any',
  chapterSink: 9,
  dropCapLines: 3,
  imprint: 'Turner',
  frontMatter: 'auto',
  contents: 'auto',
  colophon: 'auto',
  minLeaves: 6,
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
