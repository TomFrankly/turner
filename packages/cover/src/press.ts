import { GOLD } from './design.ts';
import type { JacketFont } from './fonts.ts';
import type { Measure } from './lines.ts';
import { fitText } from './text.ts';

/** The context of a canvas of either kind, in a window or a worker. */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Style {
  font: JacketFont;
  capitals?: boolean;
  /** Letterspacing, em. */
  spacing?: number;
  /** Baseline to baseline, em. */
  leading?: number;
}

export interface Setting {
  max: number;
  /** Type is never set smaller; the end of the text is left out instead. */
  min?: number;
  lines?: number;
  /** Rather than set type smaller than this, a long word is divided. */
  comfort?: number;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  /** Prints nothing rather than leave words out. */
  whole?: boolean;
}

/** Where a text came to stand. */
export interface Printed {
  top: number;
  bottom: number;
  size: number;
}

/** Height of the capitals, em. */
const CAP: Record<JacketFont, number> = {
  'Jacket Display': 0.7,
  'Jacket Subhead': 0.7,
  'Jacket Text': 0.66,
  'Jacket Text Italic': 0.66,
  'Jacket Roman': 0.63,
  'Jacket Soft': 0.7,
  'Jacket Sans': 0.7,
  'Jacket Gothic': 0.735,
  'Jacket Typewriter': 0.58,
};

/** What stands in for a letter that a typeface lacks, or for a typeface that did not load. */
const FALLBACK: Partial<Record<JacketFont, string>> = {
  'Jacket Sans': 'system-ui, sans-serif',
  'Jacket Gothic': '"Arial Narrow", system-ui, sans-serif',
  'Jacket Typewriter': 'ui-monospace, monospace',
};

const RIGHT_TO_LEFT =
  /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;
/** Letters that do not join, and so can be spaced. */
const SPACEABLE = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}]*$/u;

/**
 * Prints type, rules and ornaments in one colour, or in gold leaf. Leaf also marks the alpha channel if
 * `leafAlpha` is below 1, for a renderer that gives metal another finish than cloth.
 */
export class Press {
  constructor(
    readonly ctx: Context2D,
    readonly color: string,
    readonly gilt = false,
    private readonly leafAlpha = 1,
    private readonly dry = false,
  ) {}

  /** A press without ink, to find out how much room something takes. */
  rehearsal(): Press {
    return new Press(this.ctx, this.color, this.gilt, this.leafAlpha, true);
  }

  /** The same press with another ink. */
  with(color: string, gilt = false): Press {
    return new Press(this.ctx, color, gilt, this.leafAlpha, this.dry);
  }

  get ink(): string {
    return this.gilt ? GOLD : this.color;
  }

  stamp(draw: (ctx: Context2D) => void): void {
    if (this.dry) return;
    const { ctx } = this;
    ctx.fillStyle = ctx.strokeStyle = this.ink;
    draw(ctx);
    if (!this.gilt || this.leafAlpha === 1) return;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1 - this.leafAlpha;
    draw(ctx);
    ctx.restore();
  }

  fill({ x, y, width, height }: Rect): void {
    this.stamp((ctx) => ctx.fillRect(x, y, width, height));
  }

  rule(x: number, y: number, width: number, weight: number): void {
    this.fill({ x, y, width, height: weight });
  }

  frame({ x, y, width, height }: Rect, weight: number): void {
    this.stamp((ctx) => {
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.rect(x + weight, y + weight, width - 2 * weight, height - 2 * weight);
      ctx.fill('evenodd');
    });
  }

  /**
   * Sets text as large as the box and `setting` allow. Its ink stays inside the box, accents and descenders
   * included, whatever the script.
   */
  set(text: string | undefined, style: Style, box: Rect, setting: Setting): Printed | undefined {
    if (!text || box.width <= 0 || box.height <= 0) return undefined;
    const { ctx } = this;
    const words = style.capitals ? text.toLocaleUpperCase() : text;
    const spacing = SPACEABLE.test(words) ? (style.spacing ?? 0) : 0;
    const use = (size: number) => {
      ctx.font = `${size}px "${style.font}", ${FALLBACK[style.font] ?? 'Georgia, serif'}`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing * size}px`;
    };
    ctx.save();
    ctx.fontKerning = 'normal';
    ctx.textBaseline = 'alphabetic';
    ctx.direction = RIGHT_TO_LEFT.test(words) ? 'rtl' : 'ltr';
    ctx.textAlign = 'left';
    use(100);
    const measure: Measure = (line) => {
      const {
        width,
        actualBoundingBoxLeft: before,
        actualBoundingBoxRight: after,
      } = ctx.measureText(line);
      // Italics and swashes can reach beyond their advance.
      return Math.max(width - spacing * 100, after, before + after) / 100;
    };
    const extent = ctx.measureText(words);
    const cap = CAP[style.font];
    // Accents and the characters of other scripts can rise above the capitals.
    const ascent = Math.max(cap, extent.actualBoundingBoxAscent / 100);
    const descent = Math.max(0, extent.actualBoundingBoxDescent / 100);
    const leading = Math.max(
      style.leading ?? (style.capitals ? 1.05 : 1.06),
      ascent + descent + 0.03,
    );
    const fit = fitText(
      words,
      measure,
      {
        width: box.width,
        height: box.height,
        max: setting.max,
        min: setting.min ?? 0,
        maxLines: setting.lines ?? 1,
        ...(setting.comfort && { comfort: setting.comfort }),
      },
      { ascent, descent, leading },
    );
    if ((fit.cut && setting.whole) || fit.size <= 0) {
      ctx.restore();
      return undefined;
    }
    const { size, lines } = fit;
    use(size);
    // The box holds the whole of the ink; what the eye aligns is capitals and baselines.
    const height = size * (cap + leading * (lines.length - 1));
    const lowest = box.y + box.height - size * descent;
    const highest = box.y + size * ascent;
    const wanted =
      setting.valign === 'middle'
        ? box.y + (box.height - height) / 2 + size * cap
        : setting.valign === 'bottom'
          ? box.y + box.height - height + size * cap
          : box.y + size * cap;
    const first = Math.max(highest, Math.min(wanted, lowest - size * leading * (lines.length - 1)));
    const align = setting.align ?? 'center';
    this.stamp(() => {
      lines.forEach((line, i) => {
        const { width, actualBoundingBoxLeft: before } = ctx.measureText(line);
        const free = box.width - (width - spacing * size);
        const start = align === 'left' ? Math.max(0, before) : align === 'right' ? free : free / 2;
        ctx.fillText(line, box.x + start, first + i * size * leading);
      });
    });
    ctx.restore();
    const bottom = first + size * leading * (lines.length - 1);
    return { top: first - size * cap, bottom, size };
  }

  /** Runs `draw` with +x down the spine, so that text is upright when the book lies face up. */
  downward(axis: number, draw: () => void): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(axis, 0);
    ctx.rotate(Math.PI / 2);
    draw();
    ctx.restore();
  }
}
