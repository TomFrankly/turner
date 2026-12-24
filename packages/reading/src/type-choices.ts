import { resolveStyle, type BookStyle, type StyleOverrides } from '@turner/typeset/style';
import { memory } from './memory.ts';

/** How a reader likes their type, as positions on the scales in `TYPE_OPTIONS`. */
export interface TypeChoices {
  size: number;
  spacing: number;
  margins: number;
  weight: number;
}

export interface TypeOption {
  key: keyof TypeChoices;
  label: string;
  /** What each position is called, from least to most. */
  steps: readonly string[];
  /** The book as its designer left it. */
  standard: number;
}

/** Multiples of the book's own size: about a sixth more each time. */
const SIZES = [0.87, 1, 1.17, 1.37, 1.6, 1.87, 2.2];
const SPACINGS = [0.92, 1, 1.12, 1.26];
const MARGINS = [0.55, 1, 1.3];
/** Added to the weight of every face, on a scale where regular is 400 and bold 700. */
const WEIGHTS = [0, 100, 200];
/** The typesetter makes no page shorter than this. */
const FEWEST_LINES = 12;

export const TYPE_OPTIONS: readonly TypeOption[] = [
  {
    key: 'size',
    label: 'Size',
    steps: SIZES.map((size) => `${Math.round(size * 100)}%`),
    standard: 1,
  },
  { key: 'spacing', label: 'Lines', steps: ['Close', 'Standard', 'Open', 'Wide'], standard: 1 },
  { key: 'margins', label: 'Margins', steps: ['Narrow', 'Standard', 'Wide'], standard: 1 },
  { key: 'weight', label: 'Weight', steps: ['Regular', 'Medium', 'Strong'], standard: 0 },
];

/** Every book as it was designed. */
export const STANDARD_TYPE = Object.fromEntries(
  TYPE_OPTIONS.map(({ key, standard }) => [key, standard]),
) as unknown as TypeChoices;

/** The reader's choices, which hold for every book. */
export function readTypeChoices(): TypeChoices {
  const kept = memory.recall<Partial<Record<keyof TypeChoices, unknown>>>('type') ?? {};
  let choices = STANDARD_TYPE;
  for (const { key } of TYPE_OPTIONS) {
    const value = kept[key];
    if (typeof value === 'number') choices = changeType(choices, key, value);
  }
  return choices;
}

/** Moves one choice to `value`, or as near as its scale goes. */
export function changeType(
  choices: TypeChoices,
  key: keyof TypeChoices,
  value: number,
): TypeChoices {
  const { steps } = TYPE_OPTIONS.find((option) => option.key === key)!;
  const step = Math.max(0, Math.min(steps.length - 1, Math.round(value)));
  return { ...choices, [key]: step };
}

/** A book's own style, adjusted. Standard choices leave it exactly as it was. */
export function styleWith(
  choices: TypeChoices,
  own: StyleOverrides | undefined,
): StyleOverrides | undefined {
  if (TYPE_OPTIONS.every(({ key, standard }) => choices[key] === standard)) return own;
  const book = resolveStyle(own);
  const scale = SIZES[choices.size]!;
  const fontSize = book.fontSize * scale;
  // Large type fills the page better with less white around it.
  const white = MARGINS[choices.margins]! / Math.max(1, Math.sqrt(scale));
  const margins: BookStyle['margins'] = {
    // The gutter swallows some of the inner margin, and heads and folios need theirs.
    inner: Math.max(34, book.margins.inner * white),
    outer: Math.max(26, book.margins.outer * white),
    top: Math.max(46, book.margins.top * white),
    bottom: Math.max(48, book.margins.bottom * white),
  };
  const depth = book.trim.height - margins.top - margins.bottom - 0.7 * fontSize;
  const wished = (book.leading / book.fontSize) * fontSize * SPACINGS[choices.spacing]!;
  const leading = Math.min(wished, depth / (FEWEST_LINES - 1));
  return {
    ...own,
    margins,
    fontSize,
    leading,
    family: heavier(book.family, WEIGHTS[choices.weight]!),
    // A chapter begins as far down the page as before, in lines that are now deeper.
    chapterSink: Math.round((book.chapterSink * book.leading) / leading),
  };
}

function heavier(family: BookStyle['family'], by: number): BookStyle['family'] {
  if (by === 0) return family;
  const faces = Object.entries(family.faces).map(([name, face]) => [
    name,
    // 800 is the most that the bundled text faces go to.
    face.weight === undefined ? face : { ...face, weight: Math.min(800, face.weight + by) },
  ]);
  return { ...family, faces: Object.fromEntries(faces) as BookStyle['family']['faces'] };
}
