import type { BookSize, ShelfBook } from '@turner/core';
import { type BookDress, GOLD, legible, spineName, spineTitle } from './dress.ts';
import { drawMark, drawPattern, fitTitle, type JacketFont } from './neighbours.ts';
import type { Context2D, Rect } from './sheet.ts';

/**
 * Spines and covers for books that come without artwork, drawn with the typefaces, patterns and mark of
 * `@turner/cover`, at any resolution. Drawing units are hundredths of a centimetre.
 *
 * The alpha channel says what a surface is made of: 1 is cloth, leather or ink, `LEAF_ALPHA` is gold.
 */
const UNIT = 100;
export const LEAF_ALPHA = 0.5;

interface Lettering {
  font: JacketFont;
  capitals?: boolean;
  /** Letterspacing, em. */
  spacing?: number;
  /** Height of the capitals, em. */
  cap: number;
}

const DISPLAY: Lettering = { font: 'Jacket Display', cap: 0.7 };
const SUBHEAD: Lettering = { font: 'Jacket Subhead', cap: 0.7 };
const SUBHEAD_CAPS: Lettering = { font: 'Jacket Subhead', cap: 0.7, capitals: true, spacing: 0.05 };
const ROMAN: Lettering = { font: 'Jacket Text', cap: 0.66 };
const ROMAN_CAPS: Lettering = { font: 'Jacket Text', cap: 0.66, capitals: true, spacing: 0.08 };
const ITALIC: Lettering = { font: 'Jacket Text Italic', cap: 0.66 };

/** Everything a design draws with. Stamping in gold marks the alpha channel as well. */
class Press {
  constructor(
    readonly ctx: Context2D,
    private readonly gilt: boolean,
    private color: string,
  ) {
    ctx.fillStyle = ctx.strokeStyle = gilt ? GOLD : color;
    ctx.fontKerning = 'normal';
  }

  /** Runs a drawing in the lettering colour. */
  stamp(draw: (ctx: Context2D) => void): void {
    const { ctx } = this;
    ctx.fillStyle = ctx.strokeStyle = this.gilt ? GOLD : this.color;
    draw(ctx);
    if (!this.gilt) return;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1 - LEAF_ALPHA;
    draw(ctx);
    ctx.restore();
  }

  with(color: string, gilt = false): Press {
    return new Press(this.ctx, gilt, color);
  }

  rule(x: number, y: number, width: number, height: number): void {
    this.stamp((ctx) => ctx.fillRect(x, y, width, height));
  }

  frame(x: number, y: number, width: number, height: number, weight: number): void {
    this.rule(x, y, width, weight);
    this.rule(x, y + height - weight, width, weight);
    this.rule(x, y + weight, weight, height - 2 * weight);
    this.rule(x + width - weight, y + weight, weight, height - 2 * weight);
  }

  /**
   * Sets text as large as a box allows, centred in it. Returns the height of the block of ink, or 0
   * if it would have to be smaller than `min`.
   */
  set(
    text: string,
    style: Lettering,
    box: Rect,
    options: {
      max: number;
      min?: number;
      lines?: number;
      align?: 'start' | 'centre';
      top?: boolean;
    },
  ): number {
    const { ctx } = this;
    const words = style.capitals ? text.toLocaleUpperCase() : text;
    const leading = style.capitals ? 1 : 1.04;
    const use = (size: number) => {
      ctx.font = `${size}px "${style.font}", Georgia, serif`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${(style.spacing ?? 0) * size}px`;
    };
    use(100);
    const measure = (line: string) => ctx.measureText(line).width / 100;
    const fit = fitTitle(
      words,
      measure,
      { width: box.width, height: box.height, maxSize: options.max, maxLines: options.lines ?? 1 },
      leading,
    );
    if (fit.size < (options.min ?? 0)) return 0;
    use(fit.size);
    const ink = fit.size * (style.cap + leading * (fit.lines.length - 1));
    const top = options.top ? box.y : box.y + (box.height - ink) / 2;
    this.stamp(() => {
      ctx.textAlign = options.align === 'start' ? 'left' : 'center';
      const x = options.align === 'start' ? box.x : box.x + box.width / 2;
      fit.lines.forEach((line, i) => {
        ctx.fillText(line, x, top + fit.size * (style.cap + leading * i));
      });
    });
    return ink;
  }

  /** A four-petalled tool, the plainest of a finisher's ornaments. */
  flower(x: number, y: number, radius: number): void {
    this.stamp((ctx) => {
      for (let i = 0; i < 4; i++) {
        const angle = (i * Math.PI) / 2;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const at = (along: number, across: number) =>
          [
            x + radius * (along * cos - across * sin),
            y + radius * (along * sin + across * cos),
          ] as const;
        ctx.beginPath();
        ctx.moveTo(...at(0.14, 0));
        ctx.bezierCurveTo(...at(0.45, 0.42), ...at(0.8, 0.3), ...at(1, 0));
        ctx.bezierCurveTo(...at(0.8, -0.3), ...at(0.45, -0.42), ...at(0.14, 0));
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.12, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  diamond(x: number, y: number, radius: number): void {
    this.stamp((ctx) => {
      ctx.beginPath();
      ctx.moveTo(x, y - radius);
      ctx.lineTo(x + radius * 0.62, y);
      ctx.lineTo(x, y + radius);
      ctx.lineTo(x - radius * 0.62, y);
      ctx.fill();
    });
  }
}

function open(
  ctx: Context2D,
  area: Rect,
  width: number,
  height: number,
  ground: string,
  draw: () => void,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.width, area.height);
  ctx.clip();
  ctx.fillStyle = ground;
  ctx.fillRect(area.x, area.y, area.width, area.height);
  ctx.translate(area.x, area.y);
  ctx.scale(area.width / width, area.height / height);
  draw();
  ctx.restore();
}

export function paintSpine(
  ctx: Context2D,
  area: Rect,
  book: ShelfBook,
  look: BookDress,
  size: BookSize,
): void {
  const width = size.thickness * UNIT;
  const height = size.height * UNIT;
  const { palette, binding } = look;
  open(ctx, area, width, height, palette.accent, () => {
    const press = new Press(ctx, look.gilt, legible(palette.accent, palette.paper, palette.ink));
    const spine: Spine = {
      press,
      width,
      height,
      title: spineTitle(book.title),
      author: book.author.trim(),
      look,
    };
    const designs =
      binding === 'leather'
        ? [compartments]
        : binding === 'cloth'
          ? [ruled, label, plain, ruled, plain, titlePiece]
          : [plain, banded, printed, plain, label];
    designs[Math.floor(look.design * designs.length)]!(spine);
  });
}

interface Spine {
  press: Press;
  width: number;
  height: number;
  title: string;
  author: string;
  look: BookDress;
}

/** Whether a title can be set across the spine, one short word to a line. */
function fitsAcross(title: string, width: number): boolean {
  const longest = Math.max(...title.split(/\s+/).map((word) => word.length));
  return width > 270 && longest * 24 < width * 0.86 && title.split(/\s+/).length <= 5;
}

/** Runs text down the spine from `top` to `bottom`, upright when the book lies face up. */
function downward(
  { press, width }: Spine,
  text: string,
  style: Lettering,
  top: number,
  bottom: number,
  options: { max: number; lines?: number; align?: 'start' | 'centre'; share?: number },
): void {
  const { ctx } = press;
  const across = width * (options.share ?? 0.7);
  ctx.save();
  ctx.translate(width / 2, 0);
  ctx.rotate(Math.PI / 2);
  press.set(text, style, { x: top, y: -across / 2, width: bottom - top, height: across }, options);
  ctx.restore();
}

/** Title and author down the spine, the publisher's mark at the foot. The plainest and commonest. */
function plain(spine: Spine): void {
  const { press, width, height, title, author, look } = spine;
  const margin = height * 0.045;
  const mark = Math.min(width * 0.4, 90);
  press.stamp((ctx) =>
    drawMark(
      ctx as OffscreenCanvasRenderingContext2D,
      width / 2,
      height - margin,
      mark,
      ctx.fillStyle as string,
    ),
  );
  const foot = height - margin - mark - margin * 0.6;
  const jacket = look.binding === 'jacket';
  const face = jacket ? (width > 260 ? DISPLAY : SUBHEAD) : look.seed > 0.5 ? SUBHEAD : ROMAN;
  const name = author && width > 110 ? author : spineName(author);
  const split = foot - (foot - margin) * nameShare(title, name);
  downward(spine, title, face, margin, split - margin * 0.5, {
    max: Math.min(width * 0.78, jacket ? 230 : 120),
    lines: width > 230 ? 2 : 1,
    align: 'start',
    share: jacket ? 0.74 : 0.62,
  });
  if (!name) return;
  const { ctx } = press;
  ctx.save();
  ctx.translate(width / 2, 0);
  ctx.rotate(Math.PI / 2);
  // Set against the foot, so that a short name keeps its distance from the title.
  const size = Math.min(width * 0.42, jacket ? 84 : 72);
  ctx.font = `${size}px "Jacket Subhead", Georgia, serif`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  const length = ctx.measureText(name).width;
  const scale = Math.min(1, (foot - split) / length);
  const box = { x: foot - length * scale, y: -width / 2, width: length * scale + 1, height: width };
  press.set(name, SUBHEAD, box, { max: size, align: 'start' });
  ctx.restore();
}

function nameShare(title: string, name: string): number {
  if (!name) return 0;
  return Math.min(
    0.48,
    Math.max(0.2, (name.length * 0.8) / (name.length * 0.8 + title.length * 1.5)),
  );
}

/** Double rules at head and foot, title above, author beneath, as on a publisher's cloth case. */
function ruled(spine: Spine): void {
  const { press, width, height, title, author, look } = spine;
  const [head, foot] = [height * 0.045, height * 0.955];
  for (const [y, way] of [
    [head, 1],
    [foot, -1],
  ] as const) {
    press.rule(0, y, width, 9);
    press.rule(0, y + way * 22, width, 4);
  }
  const face = look.seed > 0.4 ? ROMAN_CAPS : SUBHEAD_CAPS;
  const inner = width * 0.8;
  const left = (width - inner) / 2;
  if (fitsAcross(title, width)) {
    const y = height * 0.13;
    const ink = press.set(
      title,
      face,
      { x: left, y, width: inner, height: height * 0.24 },
      {
        max: 74,
        lines: 5,
        top: true,
      },
    );
    const middle = y + ink + 70;
    press.rule(width / 2 - inner * 0.18, middle, inner * 0.36, 4);
    press.set(
      spineName(author),
      face,
      { x: left, y: middle + 62, width: inner, height: 60 },
      {
        max: 50,
        top: true,
      },
    );
    press.flower(width / 2, height * 0.72, Math.min(width * 0.22, 60));
  } else {
    const name = spineName(author);
    const split = height * 0.92 - height * 0.84 * nameShare(title, name);
    downward(spine, title, face, height * 0.1, split - 60, {
      max: 88,
      lines: width > 260 ? 2 : 1,
      share: 0.6,
    });
    press.diamond(width / 2, split, Math.min(16, width * 0.12));
    downward(spine, name, face, split + 60, height * 0.9, { max: 64, share: 0.5 });
  }
}

/** A paper or leather label pasted near the head. */
function label(spine: Spine): void {
  const { press, width, height, title, author, look } = spine;
  const { palette, binding } = look;
  const colors =
    binding === 'cloth' ? ['#e9dfc6', '#7a2c25', '#23302c', '#e9dfc6'] : ['#efe7d6', palette.ink];
  const ground = colors[Math.floor(look.seed * colors.length)]!;
  const dark = ground !== '#e9dfc6' && ground !== '#efe7d6';
  const across = fitsAcross(title, width);
  const tall = across ? height * 0.23 : height * 0.6;
  const inset = binding === 'cloth' ? width * 0.05 : 0;
  const box = { x: inset, y: height * 0.09, width: width - 2 * inset, height: tall };
  press.ctx.fillStyle = ground;
  press.ctx.fillRect(box.x, box.y, box.width, box.height);
  const print = press.with(dark ? '#efe6d2' : '#2f2620', dark && look.gilt);
  print.rule(box.x, box.y + 14, box.width, 5);
  print.rule(box.x, box.y + box.height - 19, box.width, 5);
  const name = spineName(author);
  if (across) {
    const inner = { x: box.x + 16, width: box.width - 32 };
    print.set(
      title,
      ROMAN_CAPS,
      { ...inner, y: box.y + 36, height: tall * 0.56 },
      {
        max: 62,
        lines: 5,
      },
    );
    print.rule(width / 2 - 34, box.y + tall * 0.73, 68, 3);
    print.set(name, ROMAN, { ...inner, y: box.y + tall * 0.74, height: tall * 0.17 }, { max: 52 });
  } else {
    const on: Spine = { ...spine, press: print };
    const split = box.y + tall * (1 - nameShare(title, name));
    downward(on, title, ROMAN, box.y + 60, split - 24, {
      max: 104,
      lines: width > 240 ? 2 : 1,
      share: 0.62,
    });
    downward(on, name, ITALIC, split + 24, box.y + tall - 50, { max: 70, share: 0.55 });
  }
  if (binding === 'cloth') {
    press.rule(0, height * 0.94, width, 6);
    press.rule(0, height * 0.925, width, 3);
  } else {
    press.stamp((ctx) =>
      drawMark(
        ctx as OffscreenCanvasRenderingContext2D,
        width / 2,
        height * 0.95,
        Math.min(width * 0.4, 90),
        ctx.fillStyle as string,
      ),
    );
  }
}

/** A framed title in the upper half of an otherwise bare cloth spine. */
function titlePiece(spine: Spine): void {
  const { press, width, height, title, author } = spine;
  const inset = width * 0.12;
  const name = spineName(author);
  press.frame(inset, height * 0.07, width - 2 * inset, height * 0.86, Math.min(6, width * 0.04));
  const split = height * (0.86 - 0.72 * nameShare(title, name));
  downward(spine, title, SUBHEAD_CAPS, height * 0.11, split - 40, {
    max: 92,
    lines: width > 260 ? 2 : 1,
    share: 0.52,
  });
  downward(spine, name, SUBHEAD_CAPS, split + 40, height * 0.89, { max: 60, share: 0.42 });
}

/** A jacket in two colours: the author in a band at the head, a large title beneath. */
function banded(spine: Spine): void {
  const { press, width, height, title, author, look } = spine;
  const band = height * (0.2 + 0.1 * look.seed);
  const { ctx } = press;
  ctx.fillStyle = legible(look.palette.accent, look.palette.paper, look.palette.ink);
  ctx.fillRect(0, 0, width, band);
  const reversed: Spine = { ...spine, press: press.with(look.palette.accent) };
  downward(reversed, spineName(author), SUBHEAD, 50, band - 40, { max: 96, share: 0.56 });
  downward(spine, title, width > 230 ? DISPLAY : SUBHEAD, band + 70, height * 0.92, {
    max: Math.min(width * 0.86, 240),
    lines: width > 260 ? 2 : 1,
    align: 'start',
    share: 0.76,
  });
}

/** A jacket whose patterned paper runs round the spine, with a panel left clear for the title. */
function printed(spine: Spine): void {
  const { press, width, height, title, author, look } = spine;
  const { ctx } = press;
  const { palette } = look;
  // Drawn as wide as a cover, so that the repeat has the scale it has there.
  const cover = 1400;
  ctx.save();
  ctx.translate(width / 2 - cover / 2, 0);
  drawPattern(
    ctx as OffscreenCanvasRenderingContext2D,
    { x: 0, y: 0, width: cover, height },
    title,
    { ...palette, paper: legible(palette.accent, palette.paper, palette.ink) },
  );
  ctx.restore();
  const panel = { y: height * 0.12, height: height * 0.68 };
  ctx.fillStyle = palette.ground === palette.accent ? palette.ink : palette.ground;
  ctx.fillRect(0, panel.y, width, panel.height);
  const color = palette.ground === palette.accent ? palette.accent : palette.accent;
  const on: Spine = { ...spine, press: press.with(color) };
  const name = spineName(author);
  const split = panel.y + panel.height * (1 - nameShare(title, name));
  downward(on, title, width > 230 ? DISPLAY : SUBHEAD, panel.y + 60, split - 30, {
    max: Math.min(width * 0.8, 200),
    lines: width > 260 ? 2 : 1,
    share: 0.7,
  });
  downward(on, name, SUBHEAD, split + 20, panel.y + panel.height - 50, { max: 76, share: 0.5 });
}

/** Raised bands divide a leather spine into compartments; positions are fractions of the height. */
export const BANDS = [0.17, 0.33, 0.5, 0.67, 0.83] as const;

function compartments(spine: Spine): void {
  const { press, width, height, title, author, look } = spine;
  for (const band of BANDS) {
    for (const side of [-1, 1]) press.rule(0, (band + side * 0.0155) * height - 2.5, width, 5);
  }
  press.rule(0, height * 0.018, width, 8);
  press.rule(0, height * 0.982 - 8, width, 8);

  const { ctx } = press;
  const wide = width > 210 && Math.max(...title.split(/\s+/).map((w) => w.length)) * 20 < width;
  const label = ['#6b2420', '#20302b', '#2c2620'][Math.floor(look.seed * 3)]!;
  const cell = (from: number, to: number): Rect => ({
    x: width * 0.09,
    y: (from + 0.028) * height,
    width: width * 0.82,
    height: (to - from - 0.056) * height,
  });
  const inner = (box: Rect, x: number, y: number): Rect => ({
    x: box.x + x,
    y: box.y + y,
    width: box.width - 2 * x,
    height: box.height - 2 * y,
  });
  let ornamented: [number, number][];
  if (wide) {
    ctx.fillStyle = label;
    ctx.fillRect(0, (BANDS[0] + 0.0155) * height, width, (BANDS[1] - BANDS[0] - 0.031) * height);
    press.set(title, ROMAN_CAPS, inner(cell(BANDS[0], BANDS[1]), 0, 10), { max: 60, lines: 4 });
    press.set(spineName(author), ROMAN_CAPS, cell(BANDS[1], BANDS[2]), { max: 46 });
    ornamented = [
      [0, BANDS[0]],
      [BANDS[2], BANDS[3]],
      [BANDS[3], BANDS[4]],
      [BANDS[4], 1],
    ];
  } else {
    // Too thin for lines across: the title runs down between the second band and the fourth.
    const from = (BANDS[0] + 0.02) * height;
    const to = (BANDS[3] - 0.02) * height;
    ctx.fillStyle = label;
    ctx.fillRect(0, from, width, to - from);
    press.rule(0, from + 8, width, 4);
    press.rule(0, to - 12, width, 4);
    downward(spine, title, ROMAN_CAPS, from + 40, to - 40, {
      max: 80,
      share: 0.58,
      lines: width > 200 ? 2 : 1,
    });
    downward(spine, spineName(author), ROMAN_CAPS, (BANDS[3] + 0.03) * height, height * 0.965, {
      max: 56,
      share: 0.45,
    });
    ornamented = [[0, BANDS[0]]];
  }
  for (const [from, to] of ornamented) {
    const box = cell(from, to);
    press.flower(width / 2, box.y + box.height / 2, Math.min(box.width * 0.34, box.height * 0.32));
  }
}

export function paintFront(
  ctx: Context2D,
  area: Rect,
  book: ShelfBook,
  look: BookDress,
  size: BookSize,
): void {
  const width = size.width * UNIT;
  const height = size.height * UNIT;
  const { palette, binding } = look;
  open(ctx, area, width, height, palette.accent, () => {
    const press = new Press(ctx, look.gilt, legible(palette.accent, palette.paper, palette.ink));
    if (binding === 'jacket') jacketFront(press, book, look, width, height);
    else stampedFront(press, book, look, width, height);
  });
}

/** Covers of cloth and leather: a frame, the title in the upper third, an ornament. */
function stampedFront(
  press: Press,
  book: ShelfBook,
  look: BookDress,
  width: number,
  height: number,
): void {
  const margin = width * 0.07;
  const frame = (inset: number, weight: number) =>
    press.frame(inset, inset, width - 2 * inset, height - 2 * inset, weight);
  frame(margin, 10);
  frame(margin + 24, 3.5);
  const corner = margin + 95;
  if (look.seed > 0.35) {
    for (const x of [corner, width - corner]) {
      for (const y of [corner, height - corner]) press.flower(x, y, 38);
    }
  }
  const face = look.seed > 0.5 ? ROMAN_CAPS : SUBHEAD_CAPS;
  const box = { x: width * 0.17, width: width * 0.66 };
  const ink = press.set(
    book.title,
    face,
    { ...box, y: height * 0.17, height: height * 0.3 },
    {
      max: 175,
      lines: 5,
      top: true,
    },
  );
  const middle = height * 0.17 + ink + 100;
  press.rule(width / 2 - 85, middle, 70, 4);
  press.rule(width / 2 + 15, middle, 70, 4);
  press.diamond(width / 2, middle + 2, 14);
  press.set(
    book.author,
    ROMAN,
    { ...box, y: middle + 75, height: 140 },
    { max: 84, lines: 2, top: true },
  );
  press.flower(width / 2, height * 0.73, width * 0.085);
}

function jacketFront(
  press: Press,
  book: ShelfBook,
  look: BookDress,
  width: number,
  height: number,
): void {
  const { ctx } = press;
  const { palette } = look;
  const margin = width * 0.06;
  const pattern = (area: Rect) =>
    drawPattern(ctx as OffscreenCanvasRenderingContext2D, area, spineTitle(book.title), {
      ...palette,
      paper: legible(palette.accent, palette.paper, palette.ink),
    });
  if (look.design < 0.5) {
    // The series design: a large title on a light field over a printed plate.
    const pale = palette.ground === palette.accent;
    ctx.fillStyle = palette.ground;
    ctx.fillRect(0, 0, width, height);
    const title = press.with(pale ? palette.ink : palette.accent);
    const ink = title.set(
      book.title,
      DISPLAY,
      { x: margin, y: margin, width: width - 2 * margin, height: height * 0.36 },
      { max: height * 0.2, lines: 4, align: 'start', top: true },
    );
    const name = press.with(palette.ink);
    const nameTop = margin + ink + margin * 1.4;
    name.set(
      book.author,
      SUBHEAD,
      { x: margin, y: nameTop, width: width - 2 * margin, height: 80 },
      { max: width * 0.07, align: 'start', top: true },
    );
    const top = nameTop + width * 0.05 + margin;
    pattern({ x: 0, y: top, width, height: height - top });
  } else {
    // A patterned paper with a label let into it.
    pattern({ x: 0, y: 0, width, height });
    const box = { x: width * 0.15, y: height * 0.17, width: width * 0.7, height: height * 0.36 };
    const pale = palette.ground === palette.accent;
    ctx.fillStyle = pale ? '#f2ebdd' : palette.ground;
    ctx.fillRect(box.x, box.y, box.width, box.height);
    const print = press.with(pale ? palette.ink : palette.accent);
    print.frame(box.x + 22, box.y + 22, box.width - 44, box.height - 44, 5);
    const inner = { x: box.x + 60, width: box.width - 120 };
    print.set(
      book.title,
      SUBHEAD,
      { ...inner, y: box.y + 70, height: box.height * 0.55 },
      {
        max: 190,
        lines: 4,
      },
    );
    print.set(
      book.author,
      ITALIC,
      { ...inner, y: box.y + box.height * 0.76, height: box.height * 0.13 },
      {
        max: 74,
      },
    );
  }
}

/** The back, which only ever shows on a book in the hand. */
export function paintBack(
  ctx: Context2D,
  area: Rect,
  book: ShelfBook,
  look: BookDress,
  size: BookSize,
): void {
  const width = size.width * UNIT;
  const height = size.height * UNIT;
  open(ctx, area, width, height, look.palette.accent, () => {
    const press = new Press(
      ctx,
      look.gilt,
      legible(look.palette.accent, look.palette.paper, look.palette.ink),
    );
    if (look.binding !== 'jacket') {
      const margin = width * 0.07;
      press.frame(margin, margin, width - 2 * margin, height - 2 * margin, 10);
      return;
    }
    press.stamp((c) =>
      drawMark(
        c as OffscreenCanvasRenderingContext2D,
        width / 2,
        height * 0.55,
        width * 0.14,
        c.fillStyle as string,
      ),
    );
  });
}

/** Artwork scaled to cover an area, cropped evenly. */
export function drawImageCover(
  ctx: Context2D,
  image: CanvasImageSource & { width: number; height: number },
  area: Rect,
  aspect: number,
): void {
  // `aspect` is that of the panel; the area may be a squeezed copy of it.
  const width = Math.min(image.width, image.height * aspect);
  const height = width / aspect;
  ctx.drawImage(
    image,
    (image.width - width) / 2,
    (image.height - height) / 2,
    width,
    height,
    area.x,
    area.y,
    area.width,
    area.height,
  );
}
