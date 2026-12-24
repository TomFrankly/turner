import type { CoverArt } from '@turner/core';
import type { CoverDesign } from './design.ts';

/** Everything needed to design a jacket. Only `title` and `author` are required. */
export interface JacketSpec {
  /** Lines are broken automatically; a "\n" forces the breaks. */
  title: string;
  author: string;
  /** Without a painting the jacket is printed with a pattern chosen from the title. */
  painting?: JacketPainting;
  /** Any colours left out are derived from the painting, or from the title when there is none. */
  palette?: Partial<JacketPalette>;
  back?: JacketBack;
  /** Panel sizes in centimetres. The spine depends on the page count, so pass it when known. */
  size?: Partial<JacketSize>;
  /** Output resolution. The default of 96 gives a front 2131 px high. */
  pixelsPerCm?: number;
  /** A complete design, as made by `designCover`. It takes the place of the layout described above. */
  design?: CoverDesign;
  /** What to print instead if the design's picture cannot be loaded. */
  fallback?: CoverDesign;
}

export interface JacketPainting {
  /** URL. `loadJacketSpec` resolves it against the location of the spec file. */
  src: string;
  /** The point that matters, usually a face, as fractions of the painting's width and height. */
  focus?: Point;
  /** Where the focus should land, as fractions of the painting's area on the front. */
  place?: Point;
  /** Share of the painting's width to show; reduced if the painting is too short for it. */
  span?: number;
}

export interface JacketBack {
  /** A line from the book, set large. Use the author's own words, and include quotation marks. */
  epigraph?: string;
  /** Paragraphs of descriptive copy. */
  blurb?: string[];
  /** Attribution for the cover painting. */
  credit?: string;
}

export interface JacketSize {
  width: number;
  height: number;
  spine: number;
}

/** CSS colours. */
export interface JacketPalette {
  /** Light field behind the title and the back copy. */
  ground: string;
  /** Title and spine. */
  accent: string;
  /** Small text on the ground. */
  ink: string;
  /** Text on the accent and on dark parts of the painting. */
  paper: string;
  endpaper: string;
}

export interface Point {
  x: number;
  y: number;
}

export type JacketCanvas = OffscreenCanvas;

export interface JacketArt extends CoverArt {
  front: JacketCanvas;
  back: JacketCanvas;
  spine: JacketCanvas;
  palette: JacketPalette;
  /** The design that was printed, for jackets that have one. */
  design?: CoverDesign;
}
