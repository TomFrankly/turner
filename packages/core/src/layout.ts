/**
 * Laid-out book: positioned glyphs on pages. Renderer-agnostic and JSON-serialisable.
 *
 * Units are PostScript points (1/72 in). The origin is the top-left corner of the trimmed page,
 * +x right, +y down. Baselines are given in y.
 */

export interface TrimSize {
  width: number;
  height: number;
}

export interface PageMargins {
  top: number;
  bottom: number;
  /** Gutter side. */
  inner: number;
  /** Fore-edge side. */
  outer: number;
}

/** Key into `LaidOutBook.fonts`. */
export type FontKey = string;

export interface FontRef {
  key: FontKey;
  /** File name relative to the font directory. */
  file: string;
  unitsPerEm: number;
}

/** Shaped glyphs sharing a font, size and baseline. Arrays are parallel. */
export interface GlyphRun {
  type: 'glyphs';
  font: FontKey;
  size: number;
  /** Baseline, in page points. */
  y: number;
  glyphs: number[];
  /** Absolute x of each glyph origin, in page points (kerning and justification applied). */
  xs: number[];
  /** Per-glyph baseline offsets (positive is up), present only when any is non-zero. */
  dys?: number[];
  /** Horizontal glyph scaling from microtypographic expansion; 1 when absent. */
  scaleX?: number;
  color?: InkColor;
  /** Source text, kept for search, selection and accessibility. */
  text: string;
}

export interface RuleItem {
  type: 'rule';
  x: number;
  y: number;
  width: number;
  height: number;
  color?: InkColor;
}

/** Vector ornament in page points: an SVG path placed at (x, y) and scaled. */
export interface PathItem {
  type: 'path';
  d: string;
  x: number;
  y: number;
  scale: number;
  color?: InkColor;
}

export type InkColor = 'text' | 'muted' | 'accent';

export type DisplayItem = GlyphRun | RuleItem | PathItem;

export type PageKind =
  | 'blank'
  | 'half-title'
  | 'title'
  | 'copyright'
  | 'dedication'
  | 'contents'
  | 'part'
  | 'chapter-opening'
  | 'body'
  | 'colophon';

export interface Page {
  /** 0-based position in the book. Even is recto (right-hand), odd is verso (left-hand). */
  index: number;
  kind: PageKind;
  /** Printed folio ("xii", "37"), or null when the page carries none. */
  folio: string | null;
  sectionId?: string;
  items: DisplayItem[];
}

export interface TocEntry {
  sectionId: string;
  label: string;
  depth: number;
  pageIndex: number;
  folio: string | null;
}

export interface LaidOutBook {
  meta: import('./book.ts').BookMeta;
  trim: TrimSize;
  fonts: FontRef[];
  /** Always even in length, so that every leaf has two sides. */
  pages: Page[];
  toc: TocEntry[];
}
