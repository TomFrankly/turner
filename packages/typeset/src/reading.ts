import {
  ATKINSON_HYPERLEGIBLE,
  CAVEAT,
  CEDARVILLE,
  defaultStyle,
  LA_BELLE_AURORE,
  MANSALVA,
  MYNERVE,
  PATRICK_HAND,
  EB_GARAMOND,
  LITERATA,
  SOURCE_SANS,
  type FaceName,
  type FaceSpec,
  type StyleOverrides,
  type TypeFamily,
} from './style.ts';
import type { PersonalFont } from './personal.ts';
import type { Paper } from './paper.ts';

export type TypefaceId =
  | 'garamond'
  | 'literata'
  | 'source-sans'
  | 'hyperlegible'
  | 'patrick-hand'
  | 'mynerve'
  | 'caveat'
  | 'cedarville'
  | 'belle-aurore'
  | 'mansalva'
  /** The font passed to `readingStyle`; Garamond without one. */
  | 'personal';

/** What a reader may change. Anything left out is as the book was designed. */
export interface ReadingChoices {
  /** Index into `readingSizes`. */
  size?: number;
  spacing?: 'close' | 'normal' | 'open';
  margins?: 'narrow' | 'normal' | 'wide';
  typeface?: TypefaceId;
  /** `auto` justifies unless the lines are too short to be justified well. */
  align?: 'auto' | 'justified' | 'ragged';
  hyphenation?: boolean;
  weight?: 'normal' | 'medium' | 'heavy';
  paper?: Paper;
}

/** Sizes of type, relative to the design of the book. */
export const readingSizes: readonly number[] = [0.92, 1, 1.12, 1.26, 1.44, 1.65, 1.9];
export const defaultReadingSize = 1;

interface Typeface {
  id: TypefaceId;
  name: string;
  /** For a menu. */
  description: string;
  /**
   * Handwriting. It is always ragged and undivided, and lines and pages are filled in turn, so that they are
   * the same while one writes as afterwards.
   */
  hand?: boolean;
}

interface Setting extends Typeface {
  family: TypeFamily;
  /** Brings the lower case to about the same apparent size as Garamond's, which is small. */
  scale: number;
  /** Faces with a large x-height need more air between the lines. */
  leading: number;
}

/** Every hand is written at one size and spacing, so that a change of hand keeps the ruling. */
const hand = (id: TypefaceId, description: string, family: TypeFamily): Setting => ({
  id,
  name: family.name,
  description,
  hand: true,
  family,
  scale: 1.1,
  leading: 1.14,
});

const settings: readonly Setting[] = [
  {
    id: 'garamond',
    name: 'EB Garamond',
    description: 'Classic book face',
    family: EB_GARAMOND,
    scale: 1,
    leading: 1,
  },
  {
    id: 'literata',
    name: 'Literata',
    description: 'Sturdy serif with even strokes',
    family: LITERATA,
    scale: 0.84,
    leading: 1.02,
  },
  {
    id: 'source-sans',
    name: 'Source Sans',
    description: 'Clear, warm sans-serif',
    family: SOURCE_SANS,
    scale: 0.89,
    leading: 1.02,
  },
  {
    id: 'hyperlegible',
    name: 'Atkinson Hyperlegible',
    description: 'Made for low vision',
    family: ATKINSON_HYPERLEGIBLE,
    scale: 0.88,
    leading: 1.04,
  },
  hand('patrick-hand', 'Neat print', PATRICK_HAND),
  hand('mynerve', 'Quick print; letters vary', MYNERVE),
  hand('caveat', 'Brisk hand with a brush pen', CAVEAT),
  hand('cedarville', 'Joined-up cursive', CEDARVILLE),
  hand('belle-aurore', 'Old letter hand', LA_BELLE_AURORE),
  hand('mansalva', 'Felt pen', MANSALVA),
];

export const typefaces: readonly Typeface[] = settings;

const SPACING = { close: 0.92, normal: 1, open: 1.16 };
const WEIGHT = { normal: 0, medium: 90, heavy: 180 };

/**
 * Turns a reader's choices into a style. The page keeps its trim, so larger type makes a thicker
 * book; what must give way to it (margins, the sink of a chapter, initials) does so by degrees.
 */
export function readingStyle(
  choices: ReadingChoices = {},
  personal?: Pick<PersonalFont, 'family'>,
): StyleOverrides {
  const {
    size = defaultReadingSize,
    spacing = 'normal',
    margins = 'normal',
    typeface = 'garamond',
    align = 'auto',
    hyphenation = true,
    weight = 'normal',
    paper = 'plain',
  } = choices;
  const step = Math.max(0, Math.min(readingSizes.length - 1, Math.round(size)));
  const scale = readingSizes[step]!;
  const own = typeface === 'personal' && personal;
  const setting = own
    ? hand('personal', 'Your own', personal.family)
    : (settings.find((s) => s.id === typeface) ?? settings[0]!);
  const overrides: StyleOverrides = {};
  const base = defaultStyle;

  /** 0 for type of the designed size, 1 for the largest. */
  const large = Math.max(0, (scale - 1) / (readingSizes[readingSizes.length - 1]! - 1));
  if (scale !== 1 || setting.scale !== 1 || spacing !== 'normal') {
    overrides.fontSize = round(base.fontSize * scale * setting.scale);
    // Long lines need open leading and short ones less.
    const close = 1 - 0.07 * large;
    overrides.leading = round(base.leading * scale * setting.leading * close * SPACING[spacing]);
  }
  if (scale !== 1 || setting.scale !== 1) {
    // Heads and folios are signposts: they grow, but not so far as to crowd the text.
    overrides.headSize = round(
      base.fontSize * Math.min(1.4, 1 + (scale - 1) * 0.5) * setting.scale,
    );
  }
  if (margins !== 'normal' || large > 0) {
    const narrow = { inner: 38, top: 50, outer: 36, bottom: 56 };
    const wide = { inner: 62, top: 74, outer: 86, bottom: 96 };
    const from = margins === 'wide' ? wide : margins === 'narrow' ? narrow : base.margins;
    const to = margins === 'wide' ? base.margins : narrow;
    const mix = (a: number, b: number): number => Math.round(a + (b - a) * large * 0.75);
    overrides.margins = {
      inner: mix(from.inner, to.inner),
      top: mix(from.top, to.top),
      outer: mix(from.outer, to.outer),
      bottom: mix(from.bottom, to.bottom),
    };
  }
  if (scale > 1.2) {
    overrides.chapterSink = Math.max(4, Math.round(base.chapterSink / scale));
    overrides.dropCapLines = scale > 1.4 ? 2 : 3;
    overrides.indent = 1.1;
  }
  if (align !== 'auto') overrides.align = align === 'justified' ? 'justify' : 'left';
  if (align === 'justified' && scale > 1.2) {
    // The reader insists on straight edges where few words fit: let the spaces take the strain.
    overrides.wordSpace = { natural: 0.24, stretch: 0.17, shrink: 0.08 };
    overrides.expansion = 0.025;
    overrides.hyphenation = { maxConsecutive: 3 };
  }
  if (!hyphenation) overrides.hyphenation = { ...overrides.hyphenation, enabled: false };
  if (setting.family !== base.family || weight !== 'normal') {
    overrides.family = heavier(setting.family, WEIGHT[weight]);
  }
  if (paper !== 'plain') overrides.paper = paper;
  if (setting.hand) {
    const natural = setting.family.wordSpace ?? 0.27;
    Object.assign(overrides, WRITTEN, { wordSpace: { natural, stretch: 0.11, shrink: 0.065 } });
  }
  return overrides;
}

const WRITTEN: StyleOverrides = {
  align: 'left',
  hyphenation: { enabled: false },
  expansion: 0,
  flow: 'steady',
  dropCapLines: 0,
  chapterSink: 5,
  imprint: null,
  // Blue-black, as an iron gall ink dries.
  ink: { text: '#232f4b', muted: '#5d6780', accent: '#232f4b' },
};

function heavier(family: TypeFamily, by: number): TypeFamily {
  if (by === 0) return family;
  const faces = Object.fromEntries(
    Object.entries(family.faces).map(([name, face]: [string, FaceSpec]) => {
      if (face.weight === undefined) return [name, face];
      return [name, { ...face, weight: Math.min(800, face.weight + by) }];
    }),
  ) as Record<FaceName, FaceSpec>;
  return { ...family, faces };
}

const round = (v: number): number => Math.round(v * 100) / 100;
