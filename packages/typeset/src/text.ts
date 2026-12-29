import type { DisplayItem, GlyphRun, Inline, InkColor, SystemTextItem } from '@turner/core';
import { graphemes, systemTextWidth, type MeasureText, type SystemFont } from './fallback.ts';
import type { Face, Shaped } from './fonts.ts';
import { penLine } from './pen.ts';
import type { BookStyle, FaceName } from './style.ts';
import { leftProtrusion, rightProtrusion } from './protrusion.ts';

/** Kerning and standard ligatures are on by default; books want old-style figures too. */
const TEXT_FEATURES = 'onum pnum';
/** Capitals become small capitals as well, for text set entirely in them. */
const ALL_SMALL_CAPS = 'smcp c2sc onum pnum -liga -clig';

export interface TextStyle {
  face: FaceName;
  size: number;
  features: string;
  /** Extra space after every glyph, in points. */
  tracking: number;
  /** Baseline shift, positive up, in points. */
  rise: number;
  color?: InkColor;
  decoration?: Decoration;
}

/** Marks that run along under, through or behind the text. */
export interface Decoration {
  underline?: boolean;
  /** Lines drawn under the words with a pen, for emphasis in handwriting. */
  pen?: 1 | 2;
  strikethrough?: boolean;
  highlight?: boolean;
  link?: string;
}

export interface StyledRun {
  text: string;
  style: TextStyle;
  /** The line ends after this run, wherever it stands. */
  break?: boolean;
  /** This many characters from here on are one thing to an editor, such as an equation. */
  atom?: number;
}

/** Part of a run that one font can set. */
interface Piece extends StyledRun {
  /** Letters to draw when they differ from the text. */
  drawn?: string;
  system?: boolean;
}

/** Glyphs in one style, x relative to the start of the fragment, in points. */
export interface GlyphStrip {
  style: TextStyle;
  text: string;
  glyphs: number[];
  xs: number[];
  dys: number[];
  /** Where the strip begins, and what it was made from, for finding places between its characters. */
  start: number;
  shaped?: Shaped;
  /** Points to a font unit. */
  scale?: number;
  /** Set when the text has to come from a system font; there are no glyphs then. */
  system?: { width: number; font: SystemFont };
}

/** An unbreakable piece of text, shaped. */
export interface Fragment {
  strips: GlyphStrip[];
  width: number;
  /** How far the first and last characters hang into the margin, in points. */
  hangLeft: number;
  hangRight: number;
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** Text of scripts that are written from right to left. */
export const RIGHT_TO_LEFT =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

const PLAIN_MARKS: Readonly<Record<string, string>> = {
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '−': '-',
  '‐': '-',
  '‑': '-',
  '×': 'x',
};

/** Capitals of this size stand in for small capitals in typefaces that have none. */
const FALSE_SMALL_CAP = 0.8;
/** Ordinary prose, for judging how many characters fill a line. */
const SAMPLE = 'the quick brown fox jumps over the lazy dog and says nothing of it to any of them';

/** Builds text styles from a book style, and shapes styled text. */
export class TextShaper {
  readonly style: BookStyle;
  readonly #faces: Map<string, Face>;
  readonly #hasStrong: boolean;
  readonly #measureText: MeasureText;
  readonly #extents = new Map<string, { above: number; below: number }>();

  constructor(
    style: BookStyle,
    faces: Map<string, Face>,
    measureText: MeasureText = systemTextWidth,
  ) {
    this.style = style;
    this.#faces = faces;
    this.#measureText = measureText;
    const { roman, bold } = style.family.faces;
    this.#hasStrong = roman.weight !== bold.weight;
  }

  face(name: FaceName): Face {
    const face = this.#faces.get(name);
    if (!face) throw new Error(`No "${name}" face loaded`);
    return face;
  }

  /** Whether the text looks written rather than printed. */
  get hand(): boolean {
    return this.style.family.hand ?? false;
  }

  /** The letters for a line set in `capitals`. */
  display(text: string): string {
    return this.hand ? text : text.toUpperCase();
  }

  body(overrides: Partial<TextStyle> = {}): TextStyle {
    return {
      face: 'roman',
      size: this.style.fontSize,
      features: this.hand ? '' : TEXT_FEATURES,
      tracking: 0,
      rise: 0,
      ...overrides,
    };
  }

  /** About how many characters of prose fit in `width`. */
  charactersIn(width: number, size: number): number {
    const face = this.face('roman');
    const sample = face.shape(SAMPLE, TEXT_FEATURES).width / SAMPLE.length;
    return width / ((sample / face.unitsPerEm) * size);
  }

  /** Monospaced type that looks as large as text of `size`. */
  code(size: number): TextStyle {
    const mono = this.face('mono');
    const roman = this.face('roman');
    const xHeight = (face: Face): number =>
      face.bounds(face.shape('x', '').glyphs[0]!).yMax / face.unitsPerEm;
    const match = Math.min(0.92, Math.max(0.76, (1.02 * xHeight(roman)) / xHeight(mono)));
    return this.body({ face: 'mono', size: size * match, features: '-liga -calt' });
  }

  /** Letterspaced small capitals; `tracking` in ems. */
  smallCaps(size = this.style.fontSize, tracking = 0.08): TextStyle {
    if (this.hand) return this.body({ size });
    return this.body({ size, features: ALL_SMALL_CAPS, tracking: tracking * size });
  }

  /** Letterspaced full capitals with lining figures. */
  capitals(size: number, tracking = 0.1, face: FaceName = 'display'): TextStyle {
    if (this.hand) return this.body({ size });
    return this.body({
      face,
      size,
      features: 'case lnum pnum -liga -clig',
      tracking: tracking * size,
    });
  }

  /** Applies the inline styles of the book model on top of `base`. */
  fromInlines(inlines: readonly Inline[], base: TextStyle): StyledRun[] {
    return inlines.flatMap(({ text, styles = [], break: ends, link, equation }) => {
      let style = { ...base };
      if (styles.includes('code')) style = { ...this.code(base.size), rise: base.rise };
      else {
        // Italic within italic turns back to roman, as printers do.
        const italic = styles.includes('italic') !== (base.face === 'italic');
        const bold = styles.includes('bold');
        if (this.hand) style.face = bold && this.#hasStrong ? 'bold' : 'roman';
        else style.face = bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'roman';
      }
      if (styles.includes('smallcaps') && !this.hand) {
        style.features = 'smcp onum pnum -liga -clig';
        style.tracking = 0.04 * base.size;
      }
      if (styles.includes('superscript')) {
        style.size = base.size * 0.65;
        style.rise = base.size * 0.33;
      }
      const decoration: Decoration = {};
      const underlined = styles.includes('underline');
      if (this.hand) {
        // Code has a face of its own to set it off.
        const code = styles.includes('code');
        const strong = styles.includes('bold') && !code && !this.#hasStrong;
        if (strong) decoration.pen = 2;
        else if (underlined || (styles.includes('italic') && !code)) decoration.pen = 1;
      } else if (underlined) decoration.underline = true;
      if (styles.includes('strikethrough')) decoration.strikethrough = true;
      if (styles.includes('highlight')) decoration.highlight = true;
      if (link) decoration.link = link;
      if (Object.keys(decoration).length > 0) style.decoration = decoration;

      const runs: StyledRun[] =
        equation === undefined ? [{ text, style }] : this.mathematics(text, style);
      if (equation !== undefined && runs[0]) runs[0].atom = text.length;
      if (ends && runs.length > 0) runs[runs.length - 1]!.break = true;
      return runs;
    });
  }

  /** Plain characters of an equation: single letters are variables, and lean. */
  mathematics(text: string, base: TextStyle): StyledRun[] {
    return text
      .split(/(?<!\p{L})(\p{L})(?!\p{L})/u)
      .map((piece, i) => ({
        text: piece,
        style: i % 2 ? { ...base, face: 'italic' as const } : { ...base, features: 'lnum pnum' },
      }))
      .filter((run) => run.text);
  }

  /**
   * Divides a run where its face has to give way: to a system font for characters it lacks, and to
   * reduced capitals if it has no small ones.
   */
  #pieces(run: StyledRun): Piece[] {
    const { text, style } = run;
    const face = this.face(style.face);
    let pieces: Piece[] = [run];
    if (this.hand && style.face !== 'mono' && !face.covers(text)) {
      // The straight marks that everybody writes, where a hand lacks the printer's ones.
      const drawn = Array.from(text, (c) => {
        const plain = PLAIN_MARKS[c];
        return plain && !face.covers(c) && face.covers(plain) ? plain : c;
      }).join('');
      if (face.covers(drawn)) return [{ ...run, drawn }];
    }
    if (!face.covers(text)) {
      pieces = [];
      for (const cluster of graphemes(text)) {
        const system = !face.covers(cluster);
        const last = pieces[pieces.length - 1];
        if (last && last.system === system) last.text += cluster;
        else pieces.push({ text: cluster, style, system });
      }
    }
    const caps = /\bc2sc\b/.test(style.features);
    if (!/\bsmcp\b/.test(style.features) || face.hasFeature('smcp')) return pieces;
    return pieces.flatMap((piece): Piece[] => {
      if (piece.system) return [piece];
      return piece.text
        .split(caps ? /(\p{L}+)/u : /(\p{Ll}+)/u)
        .map((part, i) => {
          const capital = part.toUpperCase();
          const small = i % 2 === 1 && capital.length === part.length;
          const size = style.size * (small ? FALSE_SMALL_CAP : 1);
          return { text: part, drawn: small ? capital : part, style: { ...style, size } };
        })
        .filter((part) => part.text);
    });
  }

  /** Shapes `runs` as one unbreakable piece, adding `suffix` in the style of the last run. */
  fragment(runs: readonly StyledRun[], suffix = ''): Fragment {
    const strips: GlyphStrip[] = [];
    let x = 0;
    let hangLeft = 0;
    let hangRight = 0;
    let afterItalic = 0;
    const { protrusion } = this.style;
    const generic = this.style.family.generic;

    const pieces: Piece[] = runs.flatMap((run) => this.#pieces(run));
    pieces.forEach(({ text: source, drawn = source, style, system }, r) => {
      const text = r === pieces.length - 1 ? drawn + suffix : drawn;
      if (!text) return;
      if (system) {
        const font: SystemFont = { family: style.face === 'mono' ? 'monospace' : generic };
        if (style.face === 'bold' || style.face === 'boldItalic') font.bold = true;
        if (style.face === 'italic' || style.face === 'boldItalic') font.italic = true;
        const width = this.#measureText(text, font) * style.size;
        const suffixed = suffix && r === pieces.length - 1 ? '\u00ad' : '';
        strips.push({
          style,
          text: source + suffixed,
          glyphs: [],
          xs: [x],
          dys: [],
          start: x,
          system: { width, font },
        });
        x += width;
        afterItalic = 0;
        hangRight = 0;
        return;
      }
      const face = this.face(style.face);
      const scale = style.size / face.unitsPerEm;
      const shaped = face.shape(text, style.features);
      const italic = style.face === 'italic' || style.face === 'boldItalic';
      // A leaning letter would run into an upright one after it; baseline punctuation is safe.
      if (!italic && afterItalic > 0 && !/^[.,]/.test(text)) x += 0.7 * afterItalic;

      const strip: GlyphStrip = {
        style,
        text: source,
        glyphs: [],
        xs: [],
        dys: [],
        start: x,
        shaped,
        scale,
      };
      if (suffix && r === pieces.length - 1) strip.text += '\u00ad';
      for (let i = 0; i < shaped.glyphs.length; i++) {
        const glyph = shaped.glyphs[i]!;
        strip.glyphs.push(glyph);
        strip.xs.push(x + shaped.dxs[i]! * scale);
        strip.dys.push(shaped.dys[i]! * scale + style.rise);
        x += shaped.advances[i]! * scale + style.tracking;
      }
      const tail = shaped.glyphs.length - 1;
      if (tail >= 0) {
        if (strips.length === 0) {
          hangLeft = leftProtrusion(text[0]!) * shaped.advances[0]! * scale * protrusion;
        }
        const over = face.bounds(shaped.glyphs[tail]!).xMax - shaped.advances[tail]!;
        afterItalic = italic ? Math.max(0, over * scale) : 0;
        hangRight =
          rightProtrusion(text[text.length - 1]!) * shaped.advances[tail]! * scale * protrusion +
          style.tracking;
      }
      strips.push(strip);
    });
    if (strips.length > 1 && strips.some((strip) => RIGHT_TO_LEFT.test(strip.text))) {
      // Within such a word, what the fonts divided still follows from right to left.
      const ends = strips.map((_, i) => strips[i + 1]?.start ?? x);
      strips.forEach((strip, i) => {
        const shift = x - ends[i]! - strip.start;
        strip.xs = strip.xs.map((at) => at + shift);
        strip.start += shift;
      });
    }
    return { strips, width: x, hangLeft, hangRight };
  }

  /** Height above the baseline and depth below it of a caret in this style. */
  extent({ face: name, size }: TextStyle): { above: number; below: number } {
    const key = `${name} ${size}`;
    let extent = this.#extents.get(key);
    if (!extent) this.#extents.set(key, (extent = this.#extentOf(name, size)));
    return extent;
  }

  #extentOf(name: FaceName, size: number): { above: number; below: number } {
    const face = this.face(name);
    const [ascender, descender] = ['d', 'p'].map((c) => {
      const glyph = face.shape(c, '').glyphs[0];
      return face.bounds(glyph ?? 0);
    });
    const scale = size / face.unitsPerEm;
    return {
      above: Math.min(1.05 * size, Math.max(0.6 * size, ascender!.yMax * scale + 0.08 * size)),
      below: Math.min(0.4 * size, Math.max(0.18 * size, -descender!.yMin * scale + 0.03 * size)),
    };
  }

  /** The characters of a fragment and the room each takes up, in the order of the text. */
  cells(fragment: Fragment): Cell[] {
    const cells: Cell[] = [];
    let at = 0;
    for (const strip of fragment.strips) {
      const text = strip.text.replace(/\u00ad$/, '');
      if (strip.system) this.#systemCells(strip, text, at, cells);
      else if (strip.shaped) shapedCells(strip, text, at, cells);
      at += text.length;
    }
    return cells;
  }

  #systemCells({ system, start }: GlyphStrip, text: string, at: number, cells: Cell[]): void {
    const { width, font } = system!;
    const whole = this.#measureText(text, font) || 1;
    const backwards = RIGHT_TO_LEFT.test(text);
    let length = 0;
    let near = 0;
    for (const cluster of graphemes(text)) {
      length += cluster.length;
      const far = (this.#measureText(text.slice(0, length), font) / whole) * width;
      const place = (x: number): number => start + (backwards ? width - x : x);
      cells.push({ at: at + length - cluster.length, from: place(near), to: place(far) });
      near = far;
    }
  }
}

/** A character as readers count them: where it starts in the text, and its sides in reading order. */
export interface Cell {
  at: number;
  from: number;
  to: number;
}

/** A ligature is divided evenly among its letters; marks belong to the letter before them. */
function shapedCells(strip: GlyphStrip, text: string, at: number, cells: Cell[]): void {
  const { start, style } = strip;
  const { advances, clusters } = strip.shaped!;
  const scale = strip.scale!;
  const sides = new Map<number, [number, number]>();
  let pen = start;
  clusters.forEach((cluster, i) => {
    const next = pen + advances[i]! * scale + style.tracking;
    const side = sides.get(cluster);
    if (side) side[1] = next;
    else sides.set(cluster, [pen, next]);
    pen = next;
  });
  const backwards = clusters.length > 1 && clusters[0]! > clusters[clusters.length - 1]!;
  const starts = [...sides.keys()].sort((a, b) => a - b);
  let g = 0;
  let from = 0;
  const letters = graphemes(text);
  starts.forEach((cluster, i) => {
    if (cluster >= text.length) return;
    const end = starts[i + 1] ?? Infinity;
    const [left, right] = sides.get(cluster)!;
    const inside: number[] = [];
    for (; g < letters.length && from < end; from += letters[g++]!.length) inside.push(from);
    if (inside.length === 0) {
      const last = cells[cells.length - 1];
      if (last) last.to = backwards ? Math.min(last.to, left) : Math.max(last.to, right);
      return;
    }
    const each = (right - left) / inside.length;
    inside.forEach((letter, n) => {
      const near = backwards ? right - n * each : left + n * each;
      cells.push({ at: at + letter, from: near, to: backwards ? near - each : near + each });
    });
  });
}

interface Mark {
  kind: 'highlight' | 'underline' | 'pen' | 'pens' | 'strikethrough' | 'link';
  href?: string;
  size: number;
  from: number;
  to: number;
  /** The strip it last covered. */
  strip: number;
}

/** Collects strips on one baseline into as few glyph runs as possible. */
export class RunBuilder {
  readonly runs: (GlyphRun | SystemTextItem)[] = [];
  readonly #y: number;
  readonly #scaleX: number;
  readonly #marks: Mark[] = [];
  #strips = 0;

  constructor(y: number, scaleX = 1) {
    this.#y = round(y);
    this.#scaleX = Math.round(scaleX * 1e4) / 1e4;
  }

  /** Places a fragment's origin at `x`. Its internal positions are scaled by `scaleX`. */
  add(fragment: Fragment, x: number): void {
    fragment.strips.forEach((strip, i) => {
      this.#strip(strip, x);
      this.#strips++;
      const { decoration } = strip.style;
      if (!decoration) return;
      const start = strip.system || strip.glyphs.length > 0 ? strip.xs[0]! : 0;
      const end = fragment.strips[i + 1]?.xs[0] ?? fragment.width;
      this.#mark(strip.style, x + start * this.#scaleX, x + end * this.#scaleX);
    });
  }

  #mark({ decoration, size }: TextStyle, from: number, to: number): void {
    const { link, ...marks } = decoration!;
    const extend = (kind: Mark['kind'], href?: string): void => {
      const open = this.#marks.findLast((m) => m.kind === kind);
      // Carries on over the word space when the text before it bore the same mark.
      if (open && open.strip === this.#strips - 1 && open.href === href) {
        open.to = to;
        open.size = Math.max(open.size, size);
        open.strip = this.#strips;
      } else {
        const mark: Mark = { kind, size, from, to, strip: this.#strips };
        if (href !== undefined) mark.href = href;
        this.#marks.push(mark);
      }
    };
    if (marks.highlight) extend('highlight');
    if (marks.underline) extend('underline');
    if (marks.pen) extend(marks.pen === 2 ? 'pens' : 'pen');
    if (marks.strikethrough) extend('strikethrough');
    if (link) extend('link', link);
  }

  /** Everything on the line, washes first so that they lie under the ink. */
  items(): DisplayItem[] {
    if (this.#marks.length === 0) return this.runs;
    const behind: DisplayItem[] = [];
    const above: DisplayItem[] = [];
    for (const { kind, href, size, from, to } of this.#marks) {
      const box = (top: number, height: number, overhang = 0) => ({
        x: round(from - overhang),
        y: round(this.#y + top * size),
        width: round(to - from + 2 * overhang),
        height: round(height * size),
      });
      if (kind === 'highlight') {
        const wash = box(-0.76, 1.02, 0.1 * size);
        behind.push({ type: 'rule', ...wash, color: 'highlight' });
      } else if (kind === 'pen' || kind === 'pens') {
        const weight = 0.055 * size;
        above.push(penLine(from, this.#y + 0.2 * size, to - from, weight));
        if (kind === 'pens') {
          above.push(penLine(from + 0.12 * size, this.#y + 0.34 * size, to - from, weight));
        }
      } else if (kind === 'underline') above.push({ type: 'rule', ...box(0.13, 0.045) });
      else if (kind === 'strikethrough') above.push({ type: 'rule', ...box(-0.24, 0.045) });
      else {
        above.push({ type: 'rule', ...box(0.15, 0.03), color: 'muted' });
        above.push({ type: 'link', href: href!, ...box(-0.8, 1.1) });
      }
    }
    return [...behind, ...this.runs, ...above];
  }

  #strip(strip: GlyphStrip, x: number): void {
    const { face, size, color, rise } = strip.style;
    if (strip.system) {
      const item: SystemTextItem = {
        type: 'system-text',
        ...strip.system.font,
        size: round(size),
        x: round(x + strip.xs[0]! * this.#scaleX),
        y: round(this.#y - rise),
        width: round(strip.system.width * this.#scaleX),
        text: strip.text,
      };
      if (color) item.color = color;
      this.runs.push(item);
      return;
    }
    const raised = strip.dys.some((d) => Math.abs(d) > 0.01);
    const last = this.runs[this.runs.length - 1];
    let run = last?.type === 'glyphs' ? last : undefined;
    if (
      !run ||
      run.font !== face ||
      run.size !== size ||
      run.color !== color ||
      raised ||
      run.dys
    ) {
      run = { type: 'glyphs', font: face, size, y: this.#y, glyphs: [], xs: [], text: '' };
      if (this.#scaleX !== 1) run.scaleX = this.#scaleX;
      if (color) run.color = color;
      if (raised) run.dys = [];
      this.runs.push(run);
    }
    for (let i = 0; i < strip.glyphs.length; i++) {
      run.glyphs.push(strip.glyphs[i]!);
      run.xs.push(round(x + strip.xs[i]! * this.#scaleX));
      run.dys?.push(round(strip.dys[i]!));
    }
    run.text += strip.text;
  }

  /** Appends characters that have no glyph of their own, such as word spaces. */
  text(text: string): void {
    const run = this.runs[this.runs.length - 1];
    if (run) run.text += text;
  }
}
