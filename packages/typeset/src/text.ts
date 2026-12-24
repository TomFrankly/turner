import type { GlyphRun, Inline, InkColor } from '@turner/core';
import type { Face } from './fonts.ts';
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
}

export interface StyledRun {
  text: string;
  style: TextStyle;
}

/** Glyphs in one style, x relative to the start of the fragment, in points. */
export interface GlyphStrip {
  style: TextStyle;
  text: string;
  glyphs: number[];
  xs: number[];
  dys: number[];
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

/** Builds text styles from a book style, and shapes styled text. */
export class TextShaper {
  readonly style: BookStyle;
  readonly #faces: Map<string, Face>;

  constructor(style: BookStyle, faces: Map<string, Face>) {
    this.style = style;
    this.#faces = faces;
  }

  face(name: FaceName): Face {
    const face = this.#faces.get(name);
    if (!face) throw new Error(`No "${name}" face loaded`);
    return face;
  }

  body(overrides: Partial<TextStyle> = {}): TextStyle {
    return {
      face: 'roman',
      size: this.style.fontSize,
      features: TEXT_FEATURES,
      tracking: 0,
      rise: 0,
      ...overrides,
    };
  }

  /** Letterspaced small capitals; `tracking` in ems. */
  smallCaps(size = this.style.fontSize, tracking = 0.08): TextStyle {
    return this.body({ size, features: ALL_SMALL_CAPS, tracking: tracking * size });
  }

  /** Letterspaced full capitals with lining figures. */
  capitals(size: number, tracking = 0.1, face: FaceName = 'display'): TextStyle {
    return this.body({
      face,
      size,
      features: 'case lnum pnum -liga -clig',
      tracking: tracking * size,
    });
  }

  /** Applies the inline styles of the book model on top of `base`. */
  fromInlines(inlines: readonly Inline[], base: TextStyle): StyledRun[] {
    return inlines.map(({ text, styles = [] }) => {
      const style = { ...base };
      // Italic within italic turns back to roman, as printers do.
      const italic = styles.includes('italic') !== (base.face === 'italic');
      const bold = styles.includes('bold');
      style.face = bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'roman';
      if (styles.includes('smallcaps')) {
        style.features = 'smcp onum pnum -liga -clig';
        style.tracking = 0.04 * base.size;
      }
      if (styles.includes('superscript')) {
        style.size = base.size * 0.65;
        style.rise = base.size * 0.33;
      }
      return { text, style };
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

    runs.forEach(({ text: source, style }, r) => {
      const text = r === runs.length - 1 ? source + suffix : source;
      if (!text) return;
      const face = this.face(style.face);
      const scale = style.size / face.unitsPerEm;
      const shaped = face.shape(text, style.features);
      const italic = style.face === 'italic' || style.face === 'boldItalic';
      // A leaning letter would run into an upright one after it; baseline punctuation is safe.
      if (!italic && afterItalic > 0 && !/^[.,]/.test(text)) x += 0.7 * afterItalic;

      const strip: GlyphStrip = { style, text: source, glyphs: [], xs: [], dys: [] };
      if (suffix && r === runs.length - 1) strip.text += '\u00ad';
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
    return { strips, width: x, hangLeft, hangRight };
  }
}

/** Collects strips on one baseline into as few glyph runs as possible. */
export class RunBuilder {
  readonly runs: GlyphRun[] = [];
  readonly #y: number;
  readonly #scaleX: number;

  constructor(y: number, scaleX = 1) {
    this.#y = round(y);
    this.#scaleX = Math.round(scaleX * 1e4) / 1e4;
  }

  /** Places a fragment's origin at `x`. Its internal positions are scaled by `scaleX`. */
  add(fragment: Fragment, x: number): void {
    for (const strip of fragment.strips) this.#strip(strip, x);
  }

  #strip(strip: GlyphStrip, x: number): void {
    const { face, size, color } = strip.style;
    const raised = strip.dys.some((d) => Math.abs(d) > 0.01);
    let run = this.runs[this.runs.length - 1];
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
