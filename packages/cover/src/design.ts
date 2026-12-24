import type { BookSize, ShelfBook } from '@turner/core';
import { contrast, lchToRgb, luminance, parseHex, rgbToLch, toHex, type Lch } from './color.ts';
import type { JacketFont } from './fonts.ts';
import {
  houseOf,
  type Family,
  type Figure,
  type House,
  type PaperPattern,
  type Scheme,
  type SlimFamily,
  type TitleFace,
} from './houses.ts';
import type { CoverImage } from './image.ts';
import { hash } from './palette.ts';
import { chance, pick } from './random.ts';
import type { JacketPalette, JacketSpec } from './spec.ts';
import { cropTo, type Crop, type ImageStudy } from './study.ts';
import { emojiIn, kindOf, wordsOf, type BookKind, type CoverWords } from './wording.ts';

/**
 * Everything decided about a cover, as about a kilobyte of plain data. The painters in `paint.ts` turn it
 * into a front, spine and back of any size and resolution, so a small copy matches the full one.
 */
export interface CoverDesign {
  kind: BookKind;
  binding: Binding;
  words: CoverWords;
  palette: CoverPalette;
  /** Lettering and ornament on the cloth are in gold leaf. */
  gilt: boolean;
  face: TitleFace;
  front: FrontDesign;
  spine: SpineLayout;
  emblem: Emblem;
  /** Where the cover shows a picture, and how. */
  art?: ArtPlacement;
  /** For all that is drawn at random. */
  seed: number;
  /** Small choices that books of a category share, and those that they do not; 0..1. */
  habit: number;
  whim: number;
}

/**
 * What the book is made of. `quarter` has a cloth spine and paper sides, `jacket` is printed paper over
 * boards, and `booklet` is folded and stitched, without boards.
 */
export type Binding = 'cloth' | 'quarter' | 'leather' | 'jacket' | 'booklet';

export type FrontDesign =
  | { layout: 'gilt' | 'label' | 'ruled' | 'lettered' | 'leather' | SlimFamily }
  | { layout: 'papered'; pattern: PaperPattern }
  | { layout: 'geometric'; figure: Figure }
  | { layout: 'picture' };

export type SpineLayout =
  | 'plain' | 'ruled' | 'label' | 'framed' | 'banded' | 'compartments' | 'picture' | 'booklet'; // prettier-ignore

/** A device stamped on the cover: an emoji or picture reduced to one colour, or an ornament. */
export type Emblem = { emoji: string } | { url: string } | { ornament: number };

export interface CoverPalette extends JacketPalette {
  /** Two colours to set beside `accent`, the main colour of cover and spine. */
  second: string;
  third: string;
}

export interface ArtPlacement {
  src: string;
  /**
   * - `whole`: a finished cover, printed as it is
   * - `bleed`: fills the front, with the lettering over it
   * - `panel`: fills the lower part of the front
   * - `band`: a strip that runs round front, spine and back
   * - `plate`: a smaller print set into the cloth
   * - `wash`: a gradient, used as coloured paper
   */
  layout: 'whole' | 'bleed' | 'panel' | 'band' | 'plate' | 'wash';
  /** `screen` prints it in dots of one colour, which suits a picture of few pixels. */
  treatment: 'color' | 'screen';
  /** The part shown on the front. */
  crop: Crop;
  /** Where it goes, in fractions of the front. */
  area: Crop;
  /** Colours from left to right, for a spine drawn without the picture. */
  strip: string[];
}

export interface DesignOptions {
  /** Outside of the closed book in cm. It decides the shape of crops, and what is too thin for boards. */
  size?: Partial<BookSize>;
}

export const DEFAULT_COVER: BookSize = { width: 14.5, height: 22.2, thickness: 3 };

/** Thinner books than this, or with no more pages, have a paper cover in place of boards. */
const SLIM_THICKNESS = 0.7;
const SLIM_PAGES = 24;
const WORDS_PER_PAGE = 280;

/** Lettering as small as this must be legible: WCAG level AA. */
export const TEXT_CONTRAST = 4.5;
export const GOLD = '#d8ab5c';

/** Designs a cover. The same book always gets the same one, whatever its text says. */
export function designCover(
  book: ShelfBook,
  art?: Pick<CoverImage, 'src' | 'study'>,
  { size }: DesignOptions = {},
): JacketSpec {
  const words = wordsOf(book);
  const kind = kindOf(book, words);
  const house = houseOf(book, kind);
  const identity = `${book.title}\n${book.author}`;
  const at = (what: string) => chance(`${identity}#${what}`);
  const slim = isSlim(book, size);

  const outside: BookSize = { ...DEFAULT_COVER, ...defined({ ...book.size, ...size }) };
  const generated = { words, kind, house, at, slim, book, seed: hash(identity) };
  const plain = withoutPicture(generated);
  // A banner of one plain colour is a wish for that colour, not a picture.
  const plainColor = art && uniform(art.study);
  if (plainColor && !book.color) {
    return designCover({ ...withoutCover(book), color: plainColor }, undefined, size && { size });
  }
  const design = art && !plainColor ? withPicture(generated, art, outside, plain) : plain;
  return {
    title: words.title,
    author: words.author ?? '',
    ...(design.art && { painting: { src: design.art.src }, fallback: plain }),
    palette: design.palette,
    size: { width: outside.width, height: outside.height, spine: outside.thickness },
    design,
  };
}

function uniform({ flat, swatches, strip }: ImageStudy): string | undefined {
  if (!flat) return undefined;
  const levels = swatches.map(({ l }) => l);
  const hues = swatches.map(({ c, h }) => [c * Math.cos(h), c * Math.sin(h)] as const);
  const spread = Math.max(
    ...[levels, hues.map(([a]) => a), hues.map(([, b]) => b)].map(
      (v) => Math.max(...v) - Math.min(...v),
    ),
  );
  return spread < 0.05 ? strip[1] : undefined;
}

function withoutCover({ coverUrl: _, ...book }: ShelfBook): ShelfBook {
  return book;
}

interface Task {
  book: ShelfBook;
  words: CoverWords;
  kind: BookKind;
  house: House;
  at: (what: string) => number;
  slim: boolean;
  seed: number;
}

function isSlim(book: ShelfBook, size?: Partial<BookSize>): boolean {
  const thickness = size?.thickness ?? book.size?.thickness;
  if (thickness !== undefined && thickness < SLIM_THICKNESS) return true;
  const pages = book.pageCount ?? (book.wordCount && book.wordCount / WORDS_PER_PAGE);
  return pages !== undefined && pages <= SLIM_PAGES;
}

function withoutPicture({ book, words, kind, house, at, slim, seed }: Task): CoverDesign {
  const scheme = colored(pick(house.schemes, at('colour')), book.color);
  const common = {
    kind,
    words,
    face: house.face,
    emblem: emblemOf(book, seed),
    seed,
    habit: house.habit,
    whim: at('whim'),
  };
  if (slim) {
    return {
      ...common,
      binding: 'booklet',
      gilt: false,
      palette: paletteOf(scheme),
      front: { layout: house.slim },
      spine: 'booklet',
    };
  }
  const { family } = house;
  const cloth = family === 'gilt' || family === 'label' || family === 'leather';
  const dark = levelOf(scheme[0]) < 0.12;
  // Gold needs a dark cloth, and quarter bindings have their colour on the spine.
  const gilt = family === 'leather' || family === 'gilt' || (family === 'papered' && dark);
  const main = gilt ? shift(scheme[0], GOLD, TEXT_CONTRAST + 0.2, 'darker') : scheme[0];
  const front: FrontDesign =
    family === 'papered'
      ? { layout: family, pattern: pick(house.papers, at('pattern')) }
      : family === 'geometric'
        ? { layout: family, figure: pick(house.figures, at('figure')) }
        : { layout: family };
  return {
    ...common,
    ...(family === 'leather' && { face: 'Jacket Roman' }),
    binding:
      family === 'leather'
        ? 'leather'
        : family === 'papered'
          ? 'quarter'
          : cloth
            ? 'cloth'
            : 'jacket',
    gilt,
    palette: paletteOf([main, scheme[1], scheme[2], scheme[3]]),
    front,
    spine: spineFor(family, house.habit),
  };
}

function spineFor(family: Family, habit: number): SpineLayout {
  switch (family) {
    case 'gilt':
      return habit < 0.6 ? 'ruled' : 'framed';
    case 'label':
      return 'label';
    case 'papered':
      return habit < 0.5 ? 'label' : 'ruled';
    case 'geometric':
      return habit < 0.5 ? 'banded' : 'plain';
    case 'ruled':
      return 'framed';
    case 'leather':
      return 'compartments';
    case 'lettered':
      return 'plain';
  }
}

/** Resolution below which a picture looks blurred when printed in full colour, pixels per cm. */
const FINE = 30;

function withPicture(
  { book, words, kind, house, at, slim }: Task,
  { src, study }: Pick<CoverImage, 'src' | 'study'>,
  size: BookSize,
  plain: CoverDesign,
): CoverDesign {
  const aspect = study.width / study.height;
  const layout = pictureLayout(study, kind, size, house.habit, at('layout'));
  const front = size.width / size.height;
  const placement = placePicture(layout, aspect, at('place'), front);
  const { area } = placement;
  const zoom =
    layout === 'band' ? Math.max(1, (area.height * size.height * aspect) / (size.width * 2.4)) : 1;
  // A band shows its full height, and as much of its length as there is room for.
  const crop = cropTo(study, (front * area.width) / area.height, Math.min(1.25, zoom));
  const density = (crop.width * study.width) / (area.width * size.width);
  const screen = !study.flat && density < FINE;

  const scheme = schemeFrom(study, at('tone'), house, layout);
  const cloth = layout === 'plate' || (layout === 'band' && house.habit < 0.6);
  const main = colored(scheme, book.color);
  // The spine takes up the tint where the front leaves off.
  if (layout === 'wash' && !book.color) main[0] = study.strip[Math.min(3, Math.floor(crop.x * 4))]!;
  const gilt = cloth && levelOf(main[0]) < 0.06 && !slim;
  if (gilt) main[0] = shift(main[0], GOLD, TEXT_CONTRAST + 0.2, 'darker');
  return {
    ...plain,
    words,
    binding: slim ? 'booklet' : cloth ? 'cloth' : 'jacket',
    gilt,
    palette: paletteOf(main),
    front: { layout: 'picture' },
    spine: slim
      ? 'booklet'
      : layout === 'band'
        ? 'picture'
        : layout === 'plate'
          ? 'ruled'
          : 'plain',
    art: {
      src,
      layout,
      treatment: screen ? 'screen' : 'color',
      crop,
      area,
      strip: study.strip,
    },
  };
}

type ArtLayout = ArtPlacement['layout'];

/** Weighs the layouts that suit a picture's shape and size. A category leans towards one of them. */
function pictureLayout(
  study: ImageStudy,
  kind: BookKind,
  size: BookSize,
  habit: number,
  whim: number,
): ArtLayout {
  const aspect = study.width / study.height;
  if (study.flat) return 'wash';
  // The shape of a book, on a published book, is as good as always a photograph of its real cover.
  if (kind === 'literature' && aspect > 0.56 && aspect < 0.82) return 'whole';
  const bleeds = Math.min(study.height, (study.width * size.height) / size.width) / size.height;
  const fills = Math.min(study.width, study.height * 1.35) / size.width;
  const weights: [ArtLayout, number][] = [
    ['bleed', bleeds < FINE ? 0 : aspect < 1.1 ? 4 : aspect < 1.9 ? 1.6 : 0.9],
    ['panel', fills < FINE || aspect < 0.8 || aspect > 3.4 ? 0 : 2.6],
    ['band', aspect < 1.35 ? 0 : aspect < 2.2 ? 1.4 : 3],
    ['plate', aspect > 3.6 ? 0.6 : 2],
  ];
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
  let left = ((0.65 * habit + 0.35 * whim + (whim < 0.25 ? 0.37 : 0)) % 1) * total;
  for (const [layout, weight] of weights) {
    left -= weight;
    if (left < 0) return layout;
  }
  return 'plate';
}

function placePicture(
  layout: ArtLayout,
  aspect: number,
  whim: number,
  front: number,
): { area: Crop } {
  switch (layout) {
    case 'whole':
    case 'bleed':
    case 'wash':
      return { area: { x: 0, y: 0, width: 1, height: 1 } };
    case 'panel': {
      // As much height as the picture has at this width, within what leaves room for the title.
      const height = Math.min(0.66, Math.max(0.46, front / Math.min(aspect, 1.6)));
      return { area: { x: 0, y: 1 - height, width: 1, height } };
    }
    case 'band': {
      // Two and a half fronts long if it can be, so that spine and back have their share.
      const height = Math.min(0.42, Math.max(0.2, (2.3 * front) / aspect));
      return { area: { x: 0, y: whim < 0.5 ? 0.9 - height : 0.12, width: 1, height } };
    }
    case 'plate': {
      const shape = Math.min(2.6, Math.max(0.8, aspect));
      const width = shape > 1.5 ? 0.76 : shape > 1 ? 0.66 : 0.52;
      const height = (width * front) / shape;
      return { area: { x: (1 - width) / 2, y: whim < 0.6 ? 0.12 : 0.86 - height, width, height } };
    }
  }
}

/** Colours to go with a picture: a cloth from its most telling hue, and others that occur in it. */
function schemeFrom(study: ImageStudy, tone: number, house: House, layout: ArtLayout): Scheme {
  const { accent, swatches } = study;
  if (accent.c < 0.025) {
    // Grey pictures sit well in any cloth, so take one from the house.
    const own = pick(house.schemes, tone);
    return [own[0], own[1], own[2], '#efece4'];
  }
  const pale = layout !== 'band' && layout !== 'plate' && tone < 0.35;
  const others = swatches.filter(({ c, l }) => c > 0.015 && l > 0.15);
  // Most pictures are mostly brown, and dark yellow is only olive: a cloth of another colour that occurs in
  // the picture sets it off better. Where there is none, a classic bookcloth will do.
  const earthy = ({ c, h }: Lch) => h > 0.35 && h < 2.5 && (h > 0.95 || c < 0.13);
  const cool = others
    .filter((color) => !earthy(color))
    .sort((a, b) => Math.min(b.c, 0.1) * b.share ** 0.4 - Math.min(a.c, 0.1) * a.share ** 0.4);
  // Prussian blue, bottle green, oxblood, aubergine.
  const fallback = { c: 0.055, h: pick([4.3, 3.1, 0.35, 5.7], (tone * 7) % 1) };
  const base = !earthy(accent)
    ? accent
    : (cool[tone > 0.7 && cool.length > 1 ? 1 : 0] ??
      (accent.h < 0.95 && tone < 0.5 ? accent : fallback));
  const cloth: Lch = pale
    ? { l: 0.82, c: Math.min(accent.c, 0.055), h: accent.h }
    : { l: 0.3 + 0.13 * tone, c: Math.min(0.075, Math.max(0.04, base.c)), h: base.h };
  const away = (h: number) => Math.abs(Math.atan2(Math.sin(h - cloth.h), Math.cos(h - cloth.h)));
  const other = [accent, ...others].sort((a, b) => away(b.h) * b.c - away(a.h) * a.c)[0];
  const second: Lch =
    other && away(other.h) > 0.6
      ? { l: pale ? 0.38 : 0.76, c: Math.min(0.13, other.c * 1.1), h: other.h }
      : { l: pale ? 0.36 : 0.78, c: pale ? 0.07 : 0.09, h: pale ? accent.h : 1.4 };
  const light = swatches.reduce((a, b) => (b.l > a.l ? b : a));
  const hex = (color: Lch) => toHex(lchToRgb(color));
  return [
    hex(cloth),
    hex(second),
    hex({ l: 0.62, c: Math.min(0.09, accent.c), h: accent.h }),
    hex({ l: 0.93, c: Math.min(0.018, light.c), h: light.h }),
  ];
}

/** The owner's colour, if any, in place of a scheme's own. */
function colored(scheme: Scheme, css: string | undefined): [string, string, string, string] {
  const [main, second, third, paper] = scheme;
  const own = css ? solidColor(css) : undefined;
  if (!own) return [main, second, third, paper];
  // The scheme's other colours stay, unless one of them would disappear on it.
  return [own, shift(second, own, 1.9), third, paper];
}

/** Completes a scheme with inks that are certain to be legible. */
export function paletteOf([main, second, third, paper]: Scheme): CoverPalette {
  const ground = levelOf(paper) > 0.6 ? paper : '#f1e8d6';
  const dark = toHex(lchToRgb({ ...lch(second), l: 0.26, c: Math.min(0.05, lch(second).c) }));
  return {
    accent: main,
    second,
    third,
    ground,
    ink: shift(dark, ground, 8),
    paper: legible(main, [ground, dark]),
    endpaper: toHex(lchToRgb({ l: 0.82, c: Math.min(0.045, lch(third).c), h: lch(third).h })),
  };
}

function emblemOf(book: ShelfBook, seed: number): Emblem {
  if (book.icon) return book.icon;
  const [emoji] = emojiIn(book.title);
  return emoji ? { emoji } : { ornament: seed % 97 };
}

const lch = (hex: string) => rgbToLch(parseHex(hex));
export const levelOf = (hex: string) => luminance(parseHex(hex));
export const contrastOf = (a: string, b: string) => contrast(levelOf(a), levelOf(b));

/** Changes the lightness of a colour, and nothing else, until it stands out from another. */
export function shift(
  color: string,
  from: string,
  ratio: number,
  toward: 'darker' | 'lighter' | 'either' = 'either',
): string {
  if (contrastOf(color, from) >= ratio) return color;
  const base = lch(color);
  const seek = (step: number) => {
    for (let l = base.l; l >= 0 && l <= 1; l += step) {
      // Deep shades and pale tints hold less colour; at full strength they glare or turn to mud.
      const c = base.c * Math.min(1, l / base.l, (1 - l) / (1 - base.l) + 0.2);
      const candidate = toHex(lchToRgb({ ...base, l, c }));
      if (contrastOf(candidate, from) >= ratio) return candidate;
    }
    return undefined;
  };
  const darker = levelOf(color) <= levelOf(from);
  const first = toward === 'either' ? (darker ? -0.01 : 0.01) : toward === 'darker' ? -0.01 : 0.01;
  return seek(first) ?? seek(-first) ?? (levelOf(from) > 0.18 ? '#000000' : '#ffffff');
}

/** The first of some colours that can be read on another, or the best of them made stronger. */
export function legible(on: string, colors: readonly string[], ratio = TEXT_CONTRAST): string {
  const fit = colors.find((color) => contrastOf(color, on) >= ratio);
  if (fit) return fit;
  const best = colors.reduce((a, b) => (contrastOf(b, on) > contrastOf(a, on) ? b : a));
  return shift(best, on, ratio);
}

let parser: OffscreenCanvasRenderingContext2D | null | undefined;

/** Any opaque CSS colour as `#rrggbb`, or undefined if it is not one. */
export function solidColor(css: string): string | undefined {
  const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim())?.[1]?.toLowerCase();
  if (digits) return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`;
  parser ??=
    typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  if (!parser) return undefined;
  // An invalid value leaves the previous one, so ask from two starting points.
  const [a, b] = ['#000000', '#ffffff'].map((start) => {
    parser!.fillStyle = start;
    parser!.fillStyle = css;
    return parser!.fillStyle as string;
  });
  return a === b && /^#[0-9a-f]{6}$/.test(a!) ? a : undefined;
}

/** The typefaces a design is set in. */
export function fontsOf(design: CoverDesign): JacketFont[] {
  return [
    ...new Set<JacketFont>([
      design.face,
      'Jacket Subhead',
      'Jacket Text',
      'Jacket Text Italic',
      'Jacket Sans',
    ]),
  ];
}

const defined = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
