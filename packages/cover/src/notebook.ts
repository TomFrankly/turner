import type { BookDimensions, ShelfBook } from '@turner/core';
import { lchToRgb, luminance, parseHex, rgbToLch, toHex } from './color.ts';
import type { Emblem } from './design.ts';
import { colourEmoji } from './emblem.ts';
import type { JacketFont } from './fonts.ts';
import type { CoverImage } from './image.ts';
import { coilOf, holeAt, OVERHANG } from './notebook-size.ts';
import { hash } from './palette.ts';
import { Press, type Context2D, type Printed, type Rect, type Setting } from './press.ts';
import { chance, pick, randomFrom } from './random.ts';
import { write, type Writing, type Written } from './written.ts';
import { emojiIn, wordsOf, type CoverWords } from './wording.ts';

/** Coloured polypropylene, as it is sold for notebooks. */
const PLASTICS = [
  '#2d6a86',
  '#b8443c',
  '#3c7a58',
  '#dba03a',
  '#5d5296',
  '#3b4149',
  '#d2788a',
  '#5fa6a0',
] as const;
const CARD = '#f7f3e8';
const INK = '#2a2b30';

/** What the front of a notebook looks like. Plain data, always the same for the same note. */
export interface NotebookDesign {
  /** Colour of the covers, #rrggbb. */
  plastic: string;
  /** Inside of the covers, and the coil. */
  inside: string;
  coil: string;
  /** A ruled label stuck on, a card with a coloured head, or a strip across the cover. */
  label: 'ruled' | 'card' | 'strip';
  words: CoverWords;
  /** Printed in its own colours. */
  icon?: Exclude<Emblem, { ornament: number }>;
  seed: number;
}

/** Typefaces of any notebook, for `loadFonts`. */
export const NOTEBOOK_FONTS: readonly JacketFont[] = [
  'Jacket Soft',
  'Jacket Sans',
  'Jacket Text Italic',
];

/** The front of a notebook for a note: `color`, if it has one, is that of the plastic. */
export function designNotebook(book: ShelfBook): NotebookDesign {
  const seed = hash(`notebook ${book.id}`);
  const plastic =
    book.color && /^#[0-9a-f]{6}$/i.test(book.color)
      ? book.color
      : pick(PLASTICS, chance(`plastic ${book.id}`));
  const own = rgbToLch(parseHex(plastic));
  const [emoji] = emojiIn(book.title);
  const icon = book.icon ?? (emoji ? { emoji } : undefined);
  return {
    plastic,
    inside: toHex(lchToRgb({ ...own, l: own.l * 0.92, c: own.c * 0.8 })),
    // White goes with grey and black covers, on which a coil of the same would look like steel.
    coil: own.l < 0.36 || own.c < 0.035 ? '#e6e5df' : plastic,
    label: pick(['ruled', 'card', 'strip'] as const, chance(`label ${book.id}`)),
    words: wordsOf(book),
    ...(icon && { icon }),
    seed,
  };
}

export interface PaintNotebookOptions {
  /** The note's icon if it is a picture, from `loadBookImages`. */
  icon?: CoverImage | undefined;
  /** Paints the holes as well, for a stand-in whose cover has none. */
  holes?: boolean;
  /** Has this stand in place of the title, and says where. */
  writing?: Writing | undefined;
}

/** Hundredths of a centimetre. */
const UNIT = 100;
/** Kept free along the coil, cm. */
const BOUND = 1.15;

/**
 * Paints the front of a notebook, its coil on the left, into any part of any canvas. Load the typefaces first.
 * Text always fits; an `area` a few dozen pixels wide gets the same picture in small. Returns where the letters are for a
 * title that is being written.
 */
export function paintNotebook(
  ctx: Context2D,
  area: Rect,
  design: NotebookDesign,
  dimensions: BookDimensions,
  { icon, holes = false, writing }: PaintNotebookOptions = {},
): Written | undefined {
  const width = (dimensions.pageWidth + dimensions.boardSquare) * UNIT;
  const height = (dimensions.pageHeight + 2 * dimensions.boardSquare) * UNIT;
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.width, area.height);
  ctx.clip();
  ctx.translate(area.x, area.y);
  ctx.scale(area.width / width, area.height / height);
  paintPlastic(ctx, design, width, height);
  const free = { x: BOUND * UNIT, width: width - BOUND * UNIT };
  const paint = { ruled: paintRuled, card: paintCard, strip: paintStrip }[design.label];
  const setTitle: TitleSetter = (pen, box, setting) => {
    if (!writing) return pen.set(design.words.title, TITLE, box, setting);
    written = write(ctx, writing, { ...setting, ...box }, HANDWRITTEN, { width, height });
    return undefined;
  };
  let written: Written | undefined;
  paint(ctx, design, free, height, setTitle, icon);
  if (holes) {
    const coil = coilOf(dimensions);
    ctx.fillStyle = '#17181b';
    for (let i = 0; i < coil.holes; i++) {
      const y = height / 2 + holeAt(coil, i) * UNIT;
      const { width: w, height: h } = coil.hole;
      ctx.beginPath();
      ctx.ellipse(coil.inset * UNIT, y, (w / 2) * UNIT, (h / 2) * UNIT, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.restore();
  return written;
}

/** The back cover, or the inside of either: plain plastic. */
export function paintPlastic(
  ctx: Context2D,
  design: NotebookDesign,
  width: number,
  height: number,
): void {
  ctx.fillStyle = design.plastic;
  ctx.fillRect(0, 0, width, height);
  // The sheet lets a little light through: paler over the paper beneath than where it overhangs.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fillRect(0, OVERHANG * UNIT, width - OVERHANG * UNIT, height - 2 * OVERHANG * UNIT);
  // Extruded sheet has fine lines along the direction it was drawn in.
  const random = randomFrom(design.seed);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = random() < 0.5 ? '#ffffff' : '#000000';
    ctx.globalAlpha = 0.004 + 0.007 * random();
    ctx.fillRect(random() * width, 0, 1 + random() * 14, height);
  }
  ctx.globalAlpha = 1;
}

type Span = { x: number; width: number };

/** A sheet of paper stuck to the plastic, with the shadow of its edge. */
function paste(ctx: Context2D, { x, y, width, height }: Rect, radius: number, colour = CARD) {
  const shape = (offset: number, spread: number) => {
    ctx.beginPath();
    ctx.roundRect(
      x - spread,
      y - spread + offset,
      width + 2 * spread,
      height + 2 * spread,
      radius + spread,
    );
    ctx.fill();
  };
  ctx.fillStyle = 'rgba(0, 0, 0, 0.07)';
  for (const spread of [7, 4, 1]) shape(3, spread);
  ctx.fillStyle = colour;
  shape(0, 0);
}

/** A colour of the plastic that shows up on card. */
function printing(design: NotebookDesign): string {
  const own = rgbToLch(parseHex(design.plastic));
  return toHex(lchToRgb({ ...own, l: Math.min(own.l, 0.5) }));
}

/** Draws the icon in its own colours, centred. Returns false where there is none to be had. */
function paintIcon(
  ctx: Context2D,
  design: NotebookDesign,
  picture: CoverImage | undefined,
  x: number,
  y: number,
  size: number,
): boolean {
  const { icon } = design;
  if (!icon) return false;
  const image = 'emoji' in icon ? colourEmoji(icon.emoji) : picture?.bitmap;
  if (!image) return false;
  const scale = size / Math.max(image.width, image.height);
  const [width, height] = [image.width * scale, image.height * scale];
  ctx.save();
  if ('url' in icon) {
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - height / 2, width, height, size * 0.14);
    ctx.clip();
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, x - width / 2, y - height / 2, width, height);
  ctx.restore();
  return true;
}

const TITLE = { font: 'Jacket Soft', leading: 1.1 } as const;
type TitleSetter = (
  pen: Press,
  box: Rect,
  setting: Setting & { comfort: number; lines: number; align: 'left' | 'center' },
) => Printed | undefined;
const SMALL = { font: 'Jacket Sans', capitals: true, spacing: 0.1 } as const;
/** The same typeface, for `write`. */
const HANDWRITTEN = {
  family: '"Jacket Soft", Georgia, serif',
  cap: 0.7,
  leading: TITLE.leading,
  ink: INK,
};
const HAND = { font: 'Jacket Text Italic' } as const;

/** A school label: a double frame, the title, and rules with the date written on. */
function paintRuled(
  ctx: Context2D,
  design: NotebookDesign,
  free: Span,
  height: number,
  setTitle: TitleSetter,
  picture?: CoverImage,
) {
  const { words } = design;
  const label = { x: free.x + 110, y: height * 0.17, width: free.width - 260, height: 800 };
  paste(ctx, label, 26);
  const ink = new Press(ctx, printing(design));
  const pen = new Press(ctx, INK);
  const framed = inset(label, 34);
  ink.frame(framed, 9);
  ink.frame(inset(framed, 20), 3);
  const middle = label.x + label.width / 2;
  const box = inset(framed, 62);
  const hasIcon = paintIcon(ctx, design, picture, middle, box.y + 82, 150);
  const top = hasIcon ? 190 : 20;
  const foot = 150;
  const above = pen.with(printing(design)).set(
    words.kicker ?? words.category,
    SMALL,
    { ...box, y: box.y + top, height: 44 },
    {
      max: 36,
      min: 26,
      whole: true,
    },
  );
  const start = top + (above ? 80 : 0);
  setTitle(
    pen,
    { ...box, y: box.y + start, height: box.height - start - foot },
    {
      max: 128,
      min: 40,
      comfort: 60,
      lines: 5,
      align: 'center',
      valign: 'middle',
    },
  );
  const rule = box.y + box.height - 30;
  ink.rule(box.x + 60, rule, box.width - 120, 3);
  pen.set(
    words.date ?? words.author,
    HAND,
    { x: box.x + 60, y: rule - 82, width: box.width - 120, height: 74 },
    { max: 54, min: 30, valign: 'bottom' },
  );
}

/** A printed card: a head in the colour of the plastic with the icon in it, and the title set large below. */
function paintCard(
  ctx: Context2D,
  design: NotebookDesign,
  free: Span,
  height: number,
  setTitle: TitleSetter,
  picture?: CoverImage,
) {
  const { words } = design;
  const card = {
    x: free.x + 70,
    y: height * 0.1,
    width: free.width - 180,
    height: height * 0.8,
  };
  paste(ctx, card, 18);
  const head = 330;
  // Darker than the plastic around it.
  const own = rgbToLch(parseHex(design.plastic));
  const colour = toHex(lchToRgb({ ...own, l: own.l < 0.42 ? own.l + 0.14 : own.l * 0.68 }));
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.roundRect(card.x, card.y, card.width, head, [18, 18, 0, 0]);
  ctx.fill();
  const box = { x: card.x + 80, y: card.y, width: card.width - 160, height: card.height };
  const onHead = new Press(ctx, luminance(parseHex(colour)) > 0.4 ? INK : CARD);
  const icon = design.icon !== undefined;
  if (icon) {
    ctx.fillStyle = CARD;
    ctx.beginPath();
    ctx.arc(card.x + card.width - 190, card.y + head, 130, 0, 2 * Math.PI);
    ctx.fill();
    paintIcon(ctx, design, picture, card.x + card.width - 190, card.y + head, 165);
  }
  onHead.set(
    words.kicker ?? words.category ?? words.author,
    SMALL,
    { ...box, width: box.width - (icon ? 300 : 0), y: card.y + head - 110, height: 60 },
    { max: 44, min: 28, align: 'left', valign: 'bottom', whole: true },
  );
  const pen = new Press(ctx, INK);
  const title = setTitle(
    pen,
    { ...box, y: card.y + head + 190, height: card.height - head - 620 },
    { max: 175, min: 44, comfort: 80, lines: 6, align: 'left' },
  );
  if (title)
    pen.set(
      words.subtitle,
      HAND,
      { ...box, y: title.bottom + 70, height: 160 },
      { max: 64, min: 40, lines: 2, align: 'left', whole: true },
    );
  const ink = pen.with(colour);
  const last = card.y + card.height - 190;
  ink.rule(box.x, last, box.width, 5);
  pen.set(
    words.date,
    HAND,
    { ...box, y: last + 40, height: 80 },
    { max: 62, min: 34, align: 'left' },
  );
}

/** A broad paper strip round the cover, with the icon as a sticker above it. */
function paintStrip(
  ctx: Context2D,
  design: NotebookDesign,
  free: Span,
  height: number,
  setTitle: TitleSetter,
  picture?: CoverImage,
) {
  const { words } = design;
  const strip = { x: free.x + 30, y: height * 0.52, width: free.width, height: 620 };
  paste(ctx, strip, 0);
  const ink = new Press(ctx, printing(design));
  ink.rule(strip.x, strip.y + 26, strip.width, 10);
  ink.rule(strip.x, strip.y + strip.height - 36, strip.width, 10);
  const box = { x: strip.x + 80, y: strip.y + 80, width: strip.width - 210, height: 460 };
  const pen = new Press(ctx, INK);
  const date = words.date ?? words.author;
  setTitle(
    pen,
    { ...box, height: box.height - (date ? 120 : 0) },
    { max: 140, min: 40, comfort: 64, lines: 4, align: 'left', valign: 'middle' },
  );
  pen.set(
    date,
    HAND,
    { ...box, y: box.y + box.height - 80, height: 80 },
    { max: 56, min: 32, align: 'left', valign: 'bottom' },
  );
  if (!design.icon) return;
  const [x, y] = [strip.x + 80 + 170, height * 0.52 - 270];
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.beginPath();
  ctx.arc(x, y + 5, 173, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = CARD;
  ctx.beginPath();
  ctx.arc(x, y, 170, 0, 2 * Math.PI);
  ctx.fill();
  paintIcon(ctx, design, picture, x, y, 210);
}

const inset = ({ x, y, width, height }: Rect, by: number): Rect => ({
  x: x + by,
  y: y + by,
  width: width - 2 * by,
  height: height - 2 * by,
});
