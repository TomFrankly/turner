import type { ShelfBook } from '@turner/core';
import type { JacketFont } from './fonts.ts';
import { chance, pick } from './random.ts';
import type { BookKind } from './wording.ts';

/**
 * House styles. Books of one category are published by one house, which gives them a common typeface, layout
 * and range of colours; the book itself decides the rest.
 */
export interface House {
  family: Family;
  /** For books too slim for boards. */
  slim: SlimFamily;
  face: TitleFace;
  schemes: readonly Scheme[];
  papers: readonly PaperPattern[];
  figures: readonly Figure[];
  /** Picks among the small choices of a layout, 0..1. */
  habit: number;
}

/**
 * - `gilt`: cloth stamped with a frame and an ornament
 * - `label`: plain cloth with a printed label
 * - `papered`: patterned boards with a cloth spine
 * - `geometric`: a paper cover with an abstract figure
 * - `ruled`: pale paper, rules and type
 * - `lettered`: the title as large as it will go
 * - `leather`: bands, gilt compartments and a label
 */
export type Family = 'gilt' | 'label' | 'papered' | 'geometric' | 'ruled' | 'lettered' | 'leather';

/**
 * - `cahier`: an exercise book with a label
 * - `memo`: a report cover with ruled fields
 * - `wrapper`: a stitched pamphlet in coloured paper
 */
export type SlimFamily = 'cahier' | 'memo' | 'wrapper';

export type TitleFace = Exclude<JacketFont, 'Jacket Text Italic'>;

export type PaperPattern =
  | 'fans' | 'leaves' | 'sprigs' | 'lattice' | 'stars' | 'marble' | 'combed' | 'dashes' | 'petals'
  | 'stripes' | 'plaid' | 'terrazzo' | 'triangles' | 'waves' | 'blooms'; // prettier-ignore

export type Figure =
  | 'rings' | 'discs' | 'quarters' | 'rays' | 'hills' | 'contours' | 'steps' | 'orbits' | 'arches' | 'columns'; // prettier-ignore

/** Main colour, two to set beside it, and a pale paper. */
export type Scheme = readonly [main: string, second: string, third: string, paper: string];

/** Colours of dyed cloth and printing ink, all a little greyed, so that any may stand beside any other. */
const SCHEMES = {
  library: [
    ['#24473a', '#c9a25a', '#8fae8b', '#efe6d0'],
    ['#6d2b2c', '#d9a441', '#c98d7b', '#f1e5d3'],
    ['#2b3f63', '#d8b26a', '#8ea7c2', '#eee6d6'],
    ['#4a3328', '#c98f4e', '#a9a07c', '#f0e6d2'],
    ['#46304a', '#cfa3a0', '#a58aa9', '#efe4da'],
    ['#2b5157', '#e0b45f', '#9dbdb6', '#efe8d8'],
    ['#7c4326', '#e3bf7d', '#5d6b52', '#f3e8d5'],
  ],
  bright: [
    ['#d9553a', '#1f2a44', '#f2b544', '#f4ecdc'],
    ['#1f4e79', '#f0b23c', '#e4572e', '#f3ecdd'],
    ['#edb233', '#1d3557', '#d94f3d', '#f6eedb'],
    ['#2a7f74', '#f3c65f', '#e4674a', '#f5ecda'],
    ['#24272f', '#e65a3c', '#e9c46a', '#f2ebdc'],
    ['#d98ba0', '#6b1f3a', '#f3d9a8', '#f7eee3'],
    ['#6f9fbe', '#17324d', '#f0c05a', '#f4eee0'],
  ],
  quiet: [
    ['#aebfaa', '#33503f', '#e6c98f', '#f3eee1'],
    ['#c3ced2', '#2f4858', '#d99a78', '#f3f0e8'],
    ['#dcc3b0', '#6f3b35', '#8aa09a', '#f5eee4'],
    ['#d9cba3', '#5a4a24', '#7d9a8c', '#f5efdc'],
    ['#b9b3c9', '#443a5e', '#e2b7a0', '#f2eee8'],
    ['#a7bcb9', '#1f4a4c', '#dfa35d', '#f0efe4'],
  ],
  night: [
    ['#1f2430', '#b8a06a', '#6d7f94', '#e8e0cd'],
    ['#2d1f26', '#b0574f', '#a98f7a', '#eadfd0'],
    ['#1d3230', '#c7a45c', '#7c9c92', '#e6e2d0'],
    ['#2b2a28', '#c96a3d', '#8d8878', '#ece4d3'],
    ['#33254a', '#cf9fb0', '#8781b5', '#ebe3e0'],
    ['#402321', '#d1a054', '#94786a', '#eee2cf'],
  ],
  paper: [
    ['#efe5cd', '#a3302a', '#22211f', '#f7f1e3'],
    ['#ece6d8', '#27466b', '#22211f', '#f7f3ea'],
    ['#e9e3cc', '#3d5a3e', '#22211f', '#f6f2e2'],
    ['#f0e2cc', '#b5562b', '#2a2320', '#f8f0e2'],
    ['#e6e2da', '#6b3350', '#232024', '#f5f3ee'],
  ],
  meadow: [
    ['#4d6b3c', '#efc75e', '#d9704a', '#f3ecd6'],
    ['#c8683f', '#f3d9a0', '#3f5f5a', '#f6ecd9'],
    ['#3f6f8c', '#f2c879', '#dc7f5d', '#f2eddd'],
    ['#b8493f', '#f0cf8f', '#5b7f8a', '#f6ebda'],
    ['#7a5a86', '#f0c27b', '#7fa38f', '#f3ebe0'],
    ['#d49a35', '#5b3a2a', '#8a4a35', '#f6ecd2'],
  ],
} as const satisfies Record<string, readonly Scheme[]>;

type Range = keyof typeof SCHEMES;

interface Style {
  families: readonly Family[];
  faces: readonly TitleFace[];
  ranges: readonly Range[];
  papers: readonly PaperPattern[];
  figures: readonly Figure[];
}

const DIDONE = ['Jacket Display', 'Jacket Subhead'] as const;

/** Subjects that readers expect to look a certain way. */
const SUBJECTS: readonly [RegExp, Style][] = [
  [
    /science fiction|sci-?fi|fantasy/i,
    {
      families: ['geometric'],
      faces: ['Jacket Sans', 'Jacket Gothic'],
      ranges: ['bright', 'night'],
      papers: ['stars', 'triangles'],
      figures: ['orbits', 'rings', 'rays', 'discs', 'contours'],
    },
  ],
  [
    /gothic|horror|supernatural|ghost/i,
    {
      families: ['gilt', 'papered'],
      faces: [...DIDONE, 'Jacket Roman'],
      ranges: ['night'],
      papers: ['marble', 'leaves', 'lattice'],
      figures: ['rays', 'arches', 'contours'],
    },
  ],
  [
    /myster|crime|detective|thriller/i,
    {
      families: ['lettered'],
      faces: ['Jacket Gothic', 'Jacket Soft'],
      ranges: ['bright', 'night'],
      papers: ['stripes', 'plaid'],
      figures: ['steps', 'discs', 'columns'],
    },
  ],
  [
    /child|juvenile|young|fairy|picture/i,
    {
      families: ['papered', 'geometric'],
      faces: ['Jacket Soft'],
      ranges: ['meadow'],
      papers: ['blooms', 'terrazzo', 'triangles', 'petals', 'stars', 'waves'],
      figures: ['hills', 'arches', 'discs', 'quarters'],
    },
  ],
  [
    /poe(?:m|t)|verse/i,
    {
      families: ['papered'],
      faces: ['Jacket Roman', 'Jacket Text'],
      ranges: ['quiet', 'library'],
      papers: ['dashes', 'sprigs', 'combed', 'petals', 'leaves', 'marble', 'fans'],
      figures: ['arches', 'hills'],
    },
  ],
  [
    /philosoph|essay|religio|politic|econom/i,
    {
      families: ['ruled'],
      faces: ['Jacket Display', 'Jacket Roman', 'Jacket Text'],
      ranges: ['paper'],
      papers: ['combed', 'lattice'],
      figures: ['arches', 'steps', 'columns'],
    },
  ],
  [
    /scien|math|nature|natural|engineer|technolog/i,
    {
      families: ['geometric'],
      faces: ['Jacket Sans', 'Jacket Text'],
      ranges: ['library', 'quiet'],
      papers: ['lattice', 'triangles'],
      figures: ['contours', 'orbits', 'rings', 'columns', 'quarters'],
    },
  ],
  [
    /adventure|travel|voyage|histor|biograph/i,
    {
      families: ['gilt', 'label', 'leather'],
      faces: ['Jacket Gothic', 'Jacket Roman'],
      ranges: ['library'],
      papers: ['waves', 'plaid', 'stripes'],
      figures: ['hills', 'rays'],
    },
  ],
  [
    /^(?:fiction|novels?|literature|classics?|general fiction)$/i,
    {
      families: ['papered', 'gilt'],
      faces: ['Jacket Subhead', 'Jacket Roman', 'Jacket Display'],
      ranges: ['library', 'quiet'],
      papers: [
        'fans',
        'leaves',
        'sprigs',
        'marble',
        'petals',
        'dashes',
        'lattice',
        'blooms',
        'waves',
      ],
      figures: ['arches', 'hills', 'rays'],
    },
  ],
];

const ANY: Record<BookKind, Style> = {
  literature: {
    families: ['papered', 'gilt', 'label', 'leather', 'lettered', 'geometric', 'ruled'],
    faces: ['Jacket Subhead', 'Jacket Roman', 'Jacket Display', 'Jacket Soft', 'Jacket Text'],
    ranges: ['library', 'quiet', 'night', 'meadow'],
    papers: [
      'fans',
      'leaves',
      'sprigs',
      'marble',
      'petals',
      'dashes',
      'lattice',
      'combed',
      'blooms',
    ],
    figures: ['arches', 'hills', 'rays', 'discs', 'quarters'],
  },
  essay: {
    families: ['ruled', 'label', 'geometric', 'lettered'],
    faces: ['Jacket Display', 'Jacket Text', 'Jacket Roman', 'Jacket Sans'],
    ranges: ['paper', 'quiet', 'library'],
    papers: ['combed', 'lattice', 'dashes', 'stripes'],
    figures: ['steps', 'arches', 'columns', 'rings', 'contours'],
  },
  brief: {
    families: ['geometric', 'lettered', 'ruled'],
    faces: ['Jacket Sans', 'Jacket Gothic', 'Jacket Soft', 'Jacket Text'],
    ranges: ['bright', 'quiet', 'library'],
    papers: ['stripes', 'plaid', 'triangles', 'dashes'],
    figures: ['quarters', 'steps', 'rings', 'discs', 'columns', 'contours', 'rays'],
  },
  notes: {
    families: ['papered', 'label', 'geometric', 'lettered'],
    faces: ['Jacket Soft', 'Jacket Text', 'Jacket Sans', 'Jacket Typewriter', 'Jacket Roman'],
    ranges: ['meadow', 'quiet', 'library'],
    papers: [
      'terrazzo',
      'combed',
      'dashes',
      'plaid',
      'stars',
      'blooms',
      'triangles',
      'marble',
      'waves',
    ],
    figures: ['hills', 'quarters', 'discs', 'arches', 'contours'],
  },
  checklist: {
    families: ['label', 'lettered', 'ruled'],
    faces: ['Jacket Sans', 'Jacket Typewriter', 'Jacket Gothic'],
    ranges: ['bright', 'paper', 'quiet'],
    papers: ['plaid', 'stripes', 'triangles'],
    figures: ['steps', 'columns', 'quarters'],
  },
};

const SLIM: Record<BookKind, readonly SlimFamily[]> = {
  literature: ['wrapper'],
  essay: ['wrapper', 'memo'],
  brief: ['memo', 'wrapper'],
  notes: ['cahier', 'wrapper'],
  checklist: ['memo', 'cahier'],
};

/** The kind is asked of the category, not of the book, so that a category is never divided by it. */
export function houseOf(book: ShelfBook, kind: BookKind): House {
  const category = (book.category ?? '').trim().toLowerCase();
  const style = SUBJECTS.find(([subject]) => subject.test(category))?.[1] ?? ANY[kind];
  // An author keeps to one of a category's two imprints, so that a set stays together. Without a category
  // every author, or every anonymous book, has an imprint of its own.
  const loyalty = book.author.trim() || book.title;
  const second = chance(`${loyalty}#imprint`) < 0.4;
  const imprint = category ? `${category}|${second}` : `${kind}|${loyalty}`;
  const at = (what: string) => chance(`${imprint}#${what}`);
  // The two imprints of a category take different families where there is a choice.
  const first = Math.floor(chance(`${category || imprint}#family`) * style.families.length);
  const family = style.families[(first + (category && second ? 1 : 0)) % style.families.length]!;
  return {
    family,
    slim: pick(SLIM[kind], at('slim')),
    face: pick(style.faces, at('face')),
    schemes: SCHEMES[pick(style.ranges, at('range'))],
    papers: style.papers,
    figures: style.figures,
    habit: at('habit'),
  };
}
