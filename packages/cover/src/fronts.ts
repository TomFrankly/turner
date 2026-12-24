import type { BookSize } from '@turner/core';
import { lchToRgb, parseHex, rgbToLch, toHex } from './color.ts';
import { contrastOf, legible, levelOf, shift, type CoverDesign } from './design.ts';
import { stampEmblem, stampOrnament } from './emblem.ts';
import { drawFigure } from './figures.ts';
import type { CoverImage } from './image.ts';
import { printPaper, type Inks } from './papers.ts';
import { drawPicture, veilFor } from './picture.ts';
import {
  Press,
  type Context2D,
  type Printed,
  type Rect,
  type Setting,
  type Style,
} from './press.ts';
import { randomFrom, type Random } from './random.ts';
import type { Steps } from './steps.ts';

/** Drawing units per centimetre. */
export const UNIT = 100;

export interface Pictures {
  art?: CoverImage | undefined;
  icon?: CoverImage | undefined;
}

/** One panel of a cover in the course of being painted, measured in hundredths of a centimetre. */
export interface Panel {
  ctx: Context2D;
  design: CoverDesign;
  size: BookSize;
  width: number;
  height: number;
  /** In the colour, or gold, that is certain to be legible on the main colour. */
  press: Press;
  random: Random;
  pictures: Pictures;
}

/** Least size of type on a front, about 9 points, and of small print beside it. */
const LEAST = 32;
const FINE_PRINT = 26;

const CAPS: Style = { font: 'Jacket Sans', capitals: true, spacing: 0.12 };
const ITALIC: Style = { font: 'Jacket Text Italic' };

/** The style of a title in the design's own face; condensed and inscriptional faces are set in capitals. */
export function titleStyle({ face, habit }: CoverDesign, capitals = habit > 0.55): Style {
  switch (face) {
    case 'Jacket Gothic':
      return { font: face, capitals: true, spacing: 0.015, leading: 0.94 };
    case 'Jacket Display':
      return { font: face, leading: 0.94 };
    case 'Jacket Roman':
      return capitals
        ? { font: face, capitals, spacing: 0.06, leading: 0.95 }
        : { font: face, leading: 0.9 };
    case 'Jacket Text':
      return capitals ? { font: face, capitals, spacing: 0.08 } : { font: face };
    case 'Jacket Typewriter':
      return { font: face, leading: 1.1 };
    default:
      return { font: face, leading: 1 };
  }
}

export function* frontSteps(panel: Panel): Steps {
  const { ctx, design, width, height } = panel;
  ctx.fillStyle = design.palette.accent;
  ctx.fillRect(0, 0, width, height);
  yield;
  yield* LAYOUTS[design.front.layout](panel);
  if (design.binding === 'booklet') stitches(panel);
}

const LAYOUTS: Record<CoverDesign['front']['layout'], (panel: Panel) => Steps> = {
  gilt,
  leather: gilt,
  label,
  papered,
  geometric,
  ruled,
  lettered,
  cahier,
  memo,
  wrapper,
  picture,
};

/** The colour a little lighter or darker, as cloth looks where a blind tool has pressed it. */
export function tone(color: string, by: number): string {
  const lch = rgbToLch(parseHex(color));
  return toHex(lchToRgb({ ...lch, l: Math.min(0.98, Math.max(0.05, lch.l + by)) }));
}

const blind = (color: string) =>
  tone(color, levelOf(color) > 0.35 ? -0.075 : levelOf(color) < 0.02 ? 0.06 : -0.055);

/** Pattern colours that can be told from a ground, the first of them clearly. */
export function inksOn(ground: string, { palette }: CoverDesign): Inks {
  const { accent, second, third, ground: paper } = palette;
  const [a, b, c] = [accent, second, third, paper].filter(
    (color) => contrastOf(color, ground) > 1.08,
  );
  return {
    ground,
    first: shift(a ?? second, ground, 2.4),
    second: shift(b ?? third, ground, 1.8),
    third: shift(c ?? paper, ground, 1.35),
  };
}

const inset = ({ x, y, width, height }: Rect, by: number, down = by): Rect => ({
  x: x + by,
  y: y + down,
  width: width - 2 * by,
  height: height - 2 * down,
});

/**
 * Sets kicker, title, subtitle and author under one another, as one block. Returns where it ends. The title
 * gives up height so that the smaller lines always have their place.
 */
function titleBlock(
  press: Press,
  { words }: CoverDesign,
  box: Rect,
  style: Style,
  {
    max,
    align = 'center',
    lines = 6,
    accent = press,
    author = true,
    small = CAPS,
  }: {
    max: number;
    align?: NonNullable<Setting['align']>;
    lines?: number;
    /** For kicker and rule. */
    accent?: Press;
    author?: boolean;
    small?: Style;
  },
): Printed {
  const print = Math.max(FINE_PRINT, Math.min(46, box.width * 0.042));
  let { y } = box;
  const end = box.y + box.height;
  const kicker =
    words.kicker &&
    accent.set(words.kicker, CAPS, { ...box, y, height: print * 1.3 }, { max: print, align });
  if (kicker) y = kicker.bottom + print * 1.3;

  // Notes without an author are told apart by their dates.
  const by = author ? (words.author ?? words.date) : undefined;
  // The condensed face needs more height for the same presence.
  const authorSize =
    Math.min(Math.max(50, print * 1.5), 64) * (small.font === 'Jacket Subhead' ? 1.35 : 1);
  const below = (words.subtitle ? print * 4.4 : 0) + (by ? authorSize * 2.6 : 0);
  const title = press.set(
    words.title,
    style,
    { ...box, y, height: Math.max(LEAST * 1.4, end - y - below) },
    {
      max,
      min: LEAST,
      lines: words.title.length > 90 ? 12 : lines,
      align,
      comfort: Math.min(95, max * 0.5),
    },
  ) ?? { top: y, bottom: y, size: max };
  y = title.bottom + Math.min(title.size * 0.42, 70) + 12;

  if (words.subtitle) {
    const subtitle = press.set(
      words.subtitle,
      ITALIC,
      { ...box, y, height: print * 3.7 },
      { max: Math.min(print * 1.5, title.size * 0.6), min: FINE_PRINT * 0.9, lines: 3, align },
    );
    if (subtitle) y = subtitle.bottom + print * 1.2;
  }
  if (by) {
    const name = press.set(
      by,
      small,
      { ...box, y: y + print * 0.5, height: authorSize * 1.5 },
      {
        max: small.capitals ? Math.max(34, print * 1.05) : authorSize,
        min: FINE_PRINT * 0.8,
        lines: 2,
        align,
      },
    );
    if (name) y = name.bottom;
  }
  return { top: box.y, bottom: y, size: title.size };
}

/** What is left to say at the foot of a cover on which `titleBlock` has printed the author, or else the date. */
const imprint = ({ words: { author, date, category } }: CoverDesign) =>
  author && date && category ? `${category} · ${date}` : author ? (date ?? category) : category;

/** The style of names, chosen to go with that of the title. */
export function authorStyle({ face }: CoverDesign): Style {
  switch (face) {
    case 'Jacket Sans':
    case 'Jacket Gothic':
      return CAPS;
    case 'Jacket Display':
    case 'Jacket Subhead':
      return { font: 'Jacket Subhead' };
    case 'Jacket Roman':
      return { font: face };
    default:
      return { font: 'Jacket Text' };
  }
}

/* Cloth and leather */

function* gilt({ press, design, width, height, pictures, ctx }: Panel): Steps {
  const { palette, habit, whim, seed } = design;
  const margin = width * 0.062;
  const outer = inset({ x: 0, y: 0, width, height }, margin);
  if (whim > 0.45 && design.binding === 'cloth') {
    yield* diaper(ctx, inset(outer, 60), blind(palette.accent), seed);
  }
  const inner = border(press, outer, design.binding === 'leather' ? 0.1 : habit, seed);
  yield;
  const style = titleStyle(design);
  const text = inset(inner, inner.width * 0.05, height * 0.05);
  const end = titleBlock(press, design, { ...text, height: height * 0.42 }, style, {
    max: 200,
    small: authorStyle(design),
  }).bottom;
  yield;
  const foot = imprint(design);
  const footTop = inner.y + inner.height - 62;
  if (foot) press.set(foot, CAPS, { ...text, y: footTop, height: 34 }, { max: 27, whole: true });
  const space = { top: end + 40, bottom: foot ? footTop - 20 : inner.y + inner.height - 30 };
  const radius = Math.min(width * (0.13 + 0.07 * whim), (space.bottom - space.top) * 0.36);
  const center = [width / 2, (space.top + space.bottom) / 2] as const;
  if (whim > 0.45) {
    // Clear the diaper from behind the device.
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(...center, radius * 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (habit > 0.3 && radius > 60) wreath(press, ...center, radius * 1.42, seed);
  yield;
  stampEmblem(press, design.emblem, ...center, radius, pictures.icon);
}

/** A trellis pressed into the cloth without colour. */
function* diaper(ctx: Context2D, box: Rect, color: string, seed: number): Steps {
  const w = 74 + (seed % 5) * 9;
  const h = w * (1.2 + (seed % 3) * 0.3);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 5;
  ctx.beginPath();
  const reach = Math.ceil(box.height / h) + 1;
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  for (let i = -reach; i <= reach; i++) {
    for (const way of [-1, 1]) {
      ctx.moveTo(cx + i * w - (way * reach * w) / 2, cy - (reach * h) / 2);
      ctx.lineTo(cx + i * w + (way * reach * w) / 2, cy + (reach * h) / 2);
    }
  }
  ctx.stroke();
  ctx.restore();
  yield;
}

/** Draws one of the finisher's borders; returns what is left inside it. */
function border(press: Press, box: Rect, habit: number, seed: number): Rect {
  const kind = Math.min(5, Math.floor(habit * 6));
  const corners = (at: Rect) =>
    [
      [at.x, at.y],
      [at.x + at.width, at.y],
      [at.x, at.y + at.height],
      [at.x + at.width, at.y + at.height],
    ] as const;
  switch (kind) {
    case 0: {
      // A thick rule and a thin, with a flower inside each corner.
      press.frame(box, 11);
      press.frame(inset(box, 24), 4);
      for (const [x, y] of corners(inset(box, 78))) stampOrnament(press, seed % 2, x, y, 32);
      return inset(box, 60);
    }
    case 1: {
      // Two rules that cross and run past each other.
      const reach = 34;
      for (const [by, weight] of [
        [26, 7],
        [44, 3.5],
      ] as const) {
        const at = inset(box, by);
        for (const y of [at.y, at.y + at.height - weight])
          press.rule(box.x - reach * 0.3, y, box.width + reach * 0.6, weight);
        for (const x of [at.x, at.x + at.width - weight]) {
          press.fill({
            x,
            y: box.y - reach * 0.3,
            width: weight,
            height: box.height + reach * 0.6,
          });
        }
      }
      return inset(box, 66);
    }
    case 2: {
      // Corners notched by quarter circles.
      const notch = 74;
      press.stamp((ctx) => {
        for (const [by, weight] of [
          [4, 9],
          [26, 3.5],
        ] as const) {
          const at = inset(box, by);
          ctx.lineWidth = weight;
          ctx.beginPath();
          ctx.moveTo(at.x + notch, at.y);
          ctx.lineTo(at.x + at.width - notch, at.y);
          ctx.arc(at.x + at.width, at.y, notch, Math.PI, Math.PI / 2, true);
          ctx.lineTo(at.x + at.width, at.y + at.height - notch);
          ctx.arc(at.x + at.width, at.y + at.height, notch, -Math.PI / 2, Math.PI, true);
          ctx.lineTo(at.x + notch, at.y + at.height);
          ctx.arc(at.x, at.y + at.height, notch, 0, -Math.PI / 2, true);
          ctx.lineTo(at.x, at.y + notch);
          ctx.arc(at.x, at.y, notch, Math.PI / 2, 0, true);
          ctx.closePath();
          ctx.stroke();
        }
      });
      for (const [x, y] of corners(inset(box, 20))) stampOrnament(press, seed % 5, x, y, 27);
      return inset(box, 58);
    }
    case 3: {
      // Beads between two rules.
      press.frame(box, 6);
      press.frame(inset(box, 40), 6);
      const at = inset(box, 23);
      press.stamp((ctx) => {
        ctx.beginPath();
        const along = (length: number, place: (d: number) => [number, number]) => {
          const count = Math.round(length / 27);
          for (let i = 0; i < count; i++) {
            const [x, y] = place((i * length) / count);
            ctx.moveTo(x + 7, y);
            ctx.arc(x, y, 7, 0, Math.PI * 2);
          }
        };
        along(at.width, (d) => [at.x + d, at.y]);
        along(at.height, (d) => [at.x + at.width, at.y + d]);
        along(at.width, (d) => [at.x + at.width - d, at.y + at.height]);
        along(at.height, (d) => [at.x, at.y + at.height - d]);
        ctx.fill();
      });
      return inset(box, 66);
    }
    case 4: {
      // Bands at head and foot only, filled with arches.
      const deep = 92;
      for (const y of [box.y, box.y + box.height - deep]) {
        press.rule(box.x, y, box.width, 7);
        press.rule(box.x, y + deep - 7, box.width, 7);
        press.stamp((ctx) => {
          const count = Math.round(box.width / 62);
          const w = box.width / count;
          for (let i = 0; i < count; i++) {
            const x = box.x + (i + 0.5) * w;
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.arc(x, y + deep - 12, w * 0.44, Math.PI, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.ellipse(x, y + deep - 22, w * 0.09, w * 0.24, 0, 0, Math.PI * 2);
            ctx.fill();
            if (i === count - 1) continue;
            ctx.beginPath();
            ctx.arc(x + w / 2, y + 26, w * 0.09, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
      return inset(box, 10, deep + 24);
    }
    default: {
      // A single heavy frame with corner blocks.
      press.frame(inset(box, 22), 14);
      for (const [x, y] of corners(inset(box, 29))) {
        press.fill({ x: x - 34, y: y - 34, width: 68, height: 68 });
      }
      press.frame(inset(box, 52), 3.5);
      return inset(box, 72);
    }
  }
}

function wreath(press: Press, x: number, y: number, radius: number, seed: number): void {
  press.stamp((ctx) => {
    const leaves = 22 + (seed % 3) * 4;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    if (seed % 2) {
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.93, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }
    for (let i = 0; i < leaves; i++) {
      const side = i < leaves / 2 ? 1 : -1;
      const angle =
        Math.PI / 2 - side * (((i % (leaves / 2)) + 0.6) / (leaves / 2)) * Math.PI * 0.93;
      for (const lean of [-1, 1]) {
        ctx.save();
        ctx.translate(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
        ctx.rotate(angle + (side > 0 ? 0 : Math.PI) + lean * 0.55);
        ctx.beginPath();
        ctx.ellipse(0, -radius * 0.09, radius * 0.034, radius * 0.1, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  });
}

/** A label of paper laid on the cover, with a hint of its edge. */
function pasteLabel(ctx: Context2D, box: Rect, color: string, round = 0): void {
  ctx.save();
  ctx.shadowColor = 'rgb(0 0 0 / 0.35)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, round);
  ctx.fill();
  ctx.restore();
}

/** Prints a title label of one of a few designs, as tall as its text needs within the box. */
function printLabel(press: Press, design: CoverDesign, room: Rect): Rect {
  const { palette, habit } = design;
  const kind = Math.floor(habit * 3);
  const pad = 64;
  const set = (on: Press, accent: Press, box: Rect) =>
    titleBlock(on, design, inset(box, 50, pad), titleStyle(design), {
      max: 150,
      lines: 5,
      accent,
      small: authorStyle(design),
    });
  const blank = press.rehearsal();
  const needed = set(blank, blank, room).bottom - room.y + pad + 8;
  const height = Math.min(room.height, Math.max(needed, room.width * 0.52));
  const box = { ...room, height };
  pasteLabel(press.ctx, box, palette.ground);
  const accent = press.with(legible(palette.ground, [palette.accent, palette.second, palette.ink]));
  if (kind === 0) {
    accent.frame(inset(box, 16), 7);
    accent.frame(inset(box, 29), 2.5);
  } else if (kind === 1) {
    for (const y of [box.y + 20, box.y + height - 27]) accent.rule(box.x, y, box.width, 7);
    for (const y of [box.y + 34, box.y + height - 37]) accent.rule(box.x, y, box.width, 2.5);
  } else accent.frame(inset(box, 20), 3.5);
  const slack = Math.max(0, height - needed) / 2;
  // In the same room as before, so that it comes out the same.
  set(press.with(palette.ink), accent, { ...room, y: box.y + slack });
  return box;
}

function* label({ ctx, press, design, width, height, pictures }: Panel): Steps {
  const { habit, whim, palette, seed } = design;
  const place = Math.floor(((habit * 7) % 1) * 3);
  const relief = press.with(blind(palette.accent));
  if (whim > 0.35) {
    const field = inset({ x: 0, y: 0, width, height }, width * 0.05);
    yield* diaper(ctx, inset(field, 14), relief.color, seed);
    relief.frame(field, 8);
  }
  const room =
    place === 0
      ? { x: width * 0.2, y: height * 0.13, width: width * 0.6, height: height * 0.33 }
      : place === 1
        ? { x: width * 0.13, y: height * 0.1, width: width * 0.74, height: height * 0.25 }
        : { x: width * 0.24, y: height * 0.24, width: width * 0.52, height: height * 0.38 };
  const box = printLabel(press, design, room);
  yield;
  const below = box.y + box.height;
  const radius = Math.min(width * 0.15, (height - below) * 0.26);
  const center = [width / 2, below + (height - below) * 0.48] as const;
  // Pressed deeper than the trellis, in a round left clear for it.
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(...center, radius * 1.45, 0, Math.PI * 2);
  ctx.fill();
  const deep = press.with(shift(relief.color, palette.accent, 1.45));
  if (whim > 0.35) {
    deep.stamp((c) => {
      c.lineWidth = 6;
      c.beginPath();
      c.arc(...center, radius * 1.4, 0, Math.PI * 2);
      c.stroke();
    });
  }
  stampEmblem(deep, design.emblem, ...center, radius, pictures.icon);
}

/** Cloth on the spine and a little of the sides, patterned paper on the rest. */
export const QUARTER = 0.15;

/** The paper of a quarter binding; front and back are cut from one sheet. */
export function sideInks(design: CoverDesign): Inks {
  const { palette, whim } = design;
  const paper =
    whim < 0.4
      ? palette.ground
      : whim < 0.7
        ? shift(palette.third, palette.accent, 1.5)
        : tone(palette.accent, levelOf(palette.accent) > 0.25 ? 0.05 : 0.09);
  return inksOn(paper, design);
}

function* papered({ ctx, press, design, width, height, random }: Panel): Steps {
  if (design.front.layout !== 'papered') return;
  const strip = width * QUARTER;
  const sides = sideInks(design);
  yield* clipped(ctx, { x: strip, y: 0, width: width - strip, height }, (w, h) =>
    printPaper(
      design.front.layout === 'papered' ? design.front.pattern : 'leaves',
      ctx,
      w,
      h,
      sides,
      random,
    ),
  );
  if (design.habit > 0.6) clothCorners(ctx, design.palette.accent, width, height);
  if (design.gilt) for (const x of [strip - 9]) press.fill({ x, y: 0, width: 4, height });
  const middle = (strip + width) / 2;
  const w = width * 0.56;
  const box = {
    x: middle - w / 2,
    y: height * 0.15,
    width: w,
    height: height * (design.words.subtitle ? 0.36 : 0.31),
  };
  printLabel(press, design, box);
}

export function clothCorners(
  ctx: Context2D,
  color: string,
  width: number,
  height: number,
  mirrored = false,
): void {
  const reach = width * 0.19;
  const x = (at: number) => (mirrored ? width - at : at);
  ctx.fillStyle = color;
  for (const [y, way] of [
    [0, 1],
    [height, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(x(width - reach), y);
    ctx.lineTo(x(width), y);
    ctx.lineTo(x(width), y + way * reach);
    ctx.fill();
    // The turned edge of the cloth, which parts it from paper of the same colour.
    ctx.strokeStyle = blind(color);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x(width - reach), y);
    ctx.lineTo(x(width), y + way * reach);
    ctx.stroke();
  }
}

/** Runs a drawing in a box of its own, with the origin at its corner. */
export function* clipped(
  ctx: Context2D,
  box: Rect,
  draw: (width: number, height: number) => Steps,
): Steps {
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  ctx.translate(box.x, box.y);
  yield* draw(box.width, box.height);
  ctx.restore();
}

/* Printed paper */

function* geometric({ ctx, press, design, width, height, random }: Panel): Steps {
  const { palette, habit, whim } = design;
  const figure = design.front.layout === 'geometric' ? design.front.figure : 'discs';
  const margin = width * 0.075;
  const style = titleStyle(design);
  const arrangement = Math.floor(habit * 3);
  const pale = whim < 0.5;
  const draw = (box: Rect, ground: string) =>
    clipped(ctx, box, (w, h) => drawFigure(figure, ctx, w, h, inksOn(ground, design), random));
  const foot = imprint(design);

  if (arrangement === 0) {
    // Figure below, lettering above it on the main colour.
    const top = height * 0.42;
    yield* draw(
      { x: 0, y: top, width, height: height - top },
      pale ? palette.ground : tone(palette.accent, 0.07),
    );
    titleBlock(
      press,
      design,
      { x: margin, y: margin, width: width - 2 * margin, height: top - 2 * margin },
      style,
      {
        max: 230,
        align: 'left',
        accent: press.with(legible(palette.accent, [palette.second, press.color])),
        small: authorStyle(design),
      },
    );
    return;
  }
  if (arrangement === 1) {
    // The figure fills the cover, and the lettering has a block of its own at the foot.
    const block = height * (design.words.subtitle ? 0.37 : 0.33);
    const top = height - block;
    yield* draw({ x: 0, y: 0, width, height: top }, pale ? palette.ground : palette.accent);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(0, top, width, block);
    press.with(palette.second).rule(0, top, width, 14);
    titleBlock(
      press,
      design,
      {
        x: margin,
        y: top + margin * 0.95,
        width: width - 2 * margin,
        height: block - margin * 1.75,
      },
      style,
      {
        max: 200,
        align: 'left',
        accent: press.with(legible(palette.accent, [palette.second, press.color])),
        small: authorStyle(design),
      },
    );
    return;
  }
  // A framed figure on pale paper, like a plate in an atlas.
  ctx.fillStyle = palette.ground;
  ctx.fillRect(0, 0, width, height);
  const ink = press.with(palette.ink);
  const bright = press.with(legible(palette.ground, [palette.accent, palette.second, palette.ink]));
  const size = width - 2 * margin;
  const box = { x: margin, y: height - margin - size * 0.98, width: size, height: size * 0.98 };
  yield* draw(box, pale ? palette.accent : tone(palette.ground, -0.05));
  const top = margin + 58;
  ink.rule(margin, margin, size, 9);
  ink.set(
    foot,
    CAPS,
    { x: margin, y: margin + 22, width: size, height: 30 },
    { max: 27, align: 'left', whole: true },
  );
  titleBlock(
    bright,
    design,
    { x: margin, y: top + 22, width: size, height: box.y - top - 60 },
    style,
    {
      max: 210,
      align: 'left',
      accent: ink,
      small: authorStyle(design),
    },
  );
}

function* ruled({ ctx, press, design, width, height, pictures }: Panel): Steps {
  const { palette, habit, words } = design;
  const paper = levelOf(palette.accent) > 0.5 ? palette.accent : palette.ground;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);
  const ink = press.with(shift(palette.ink, paper, 7));
  const color = press.with(legible(paper, [palette.second, palette.third, palette.ink]));
  const box = inset({ x: 0, y: 0, width, height }, width * 0.06);
  if (habit < 0.5) {
    ink.frame(box, 4);
    color.frame(inset(box, 16), 4);
    color.frame(inset(box, 26), 4);
  } else {
    color.frame(box, 16);
    ink.frame(inset(box, 30), 4);
  }
  yield;
  const inner = inset(box, 80, 90);
  const small = authorStyle(design);
  const top = ink.set(
    words.author ?? words.category,
    small.capitals ? small : { ...small },
    { ...inner, height: 90 },
    {
      max: small.capitals ? 40 : 68,
      min: FINE_PRINT,
      lines: 2,
    },
  );
  const from = Math.max(height * 0.2, (top?.bottom ?? 0) + 70);
  const end = titleBlock(
    color,
    design,
    { ...inner, y: from, height: height * 0.42 },
    titleStyle(design),
    {
      max: 260,
      author: false,
      accent: ink,
    },
  ).bottom;
  const foot = words.author ? imprint(design) : words.date;
  const line = height - box.y - 128;
  ink.rule(width / 2 - 70, line, 140, 4);
  ink.set(foot, CAPS, { ...inner, y: line + 28, height: 34 }, { max: 28, whole: true });
  const space = line - 40 - (end + 60);
  const radius = Math.min(width * 0.12, space * 0.42);
  if (radius > 30)
    stampEmblem(color, design.emblem, width / 2, end + 60 + space / 2, radius, pictures.icon);
}

function* lettered({ ctx, press, design, width, height, pictures }: Panel): Steps {
  const { palette, habit, whim, words } = design;
  const margin = width * 0.075;
  const inner = width - 2 * margin;
  const bright = press.with(
    legible(palette.accent, [palette.second, palette.third, press.color], 3),
  );
  const foot = height - margin;
  const small = authorStyle(design);
  // One block of the second colour, at the head, the foot or the side.
  const block = Math.floor(((habit * 5) % 1) * 3);
  let top = margin;
  if (block === 0) {
    ctx.fillStyle = palette.second;
    ctx.fillRect(0, 0, width, height * 0.115);
    const on = press.with(legible(palette.second, [palette.accent, palette.ink, palette.ground]));
    on.set(
      words.author ?? words.date ?? words.category,
      small,
      { x: margin, y: 0, width: inner, height: height * 0.115 },
      {
        max: small.capitals ? 46 : 80,
        min: FINE_PRINT,
        align: 'left',
        valign: 'middle',
      },
    );
    top = height * 0.115 + margin;
  } else {
    if (block === 1) press.with(palette.second).rule(margin, margin, inner, 26);
    else press.with(palette.second).fill({ x: 0, y: height * 0.62, width, height: height * 0.38 });
    top = margin + (block === 1 ? 26 + margin * 0.8 : 0);
  }
  yield;
  const room = block === 2 ? height * 0.62 - margin * 1.6 : height * 0.66 - top;
  titleBlock(press, design, { x: margin, y: top, width: inner, height: room }, titleStyle(design), {
    max: 520,
    align: 'left',
    lines: 7,
    author: false,
    accent: bright,
  });
  const on =
    block === 2
      ? press.with(legible(palette.second, [palette.accent, palette.ink, palette.ground]))
      : press;
  const radius = width * (0.1 + 0.05 * whim);
  stampEmblem(on, design.emblem, width - margin - radius, foot - radius, radius, pictures.icon);
  const beside = inner - 2 * radius - 40;
  if (block !== 0) {
    on.set(
      words.author,
      small,
      { x: margin, y: foot - 150, width: beside, height: 150 },
      {
        max: small.capitals ? 48 : 90,
        min: FINE_PRINT,
        lines: 2,
        align: 'left',
        valign: (words.date ?? words.category) ? 'middle' : 'bottom',
      },
    );
  }
  const printed = block === 0 ? (words.author ?? words.date ?? words.category) : words.author;
  const line = [words.date, words.category].find((text) => text !== printed);
  on.set(
    line,
    CAPS,
    { x: margin, y: foot - 30, width: beside, height: 30 },
    { max: 28, align: 'left', valign: 'bottom', whole: true },
  );
}

/* Booklets */

/** Thread that shows where a booklet is sewn through the side. */
function stitches({ ctx, design, height, width }: Panel): void {
  const thread = legible(design.palette.accent, [design.palette.ground, design.palette.ink], 1.6);
  ctx.save();
  ctx.lineCap = 'round';
  for (const [color, dx, dy] of [
    ['rgb(0 0 0 / 0.3)', 1.5, 2],
    [thread, 0, 0],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    for (const at of [0.22, 0.42, 0.62]) {
      ctx.moveTo(width * 0.028 + dx, height * at + dy);
      ctx.lineTo(width * 0.028 + dx, height * (at + 0.16) + dy);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function* cahier({ ctx, press, design, width, height, random, pictures }: Panel): Steps {
  const { palette, habit, words } = design;
  const main = palette.accent;
  if (habit < 0.5) {
    // Paper mottled like that of old copybooks.
    ctx.fillStyle = levelOf(main) > 0.2 ? tone(main, -0.09) : tone(main, 0.1);
    for (let i = 0; i < 900; i++) {
      const [x, y, r] = [random() * width, random() * height, 7 + 17 * random() ** 2];
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * (0.35 + 0.5 * random()), random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
      if (i % 150 === 149) yield;
    }
  } else press.with(blind(main)).frame(inset({ x: 0, y: 0, width, height }, width * 0.05), 5);
  const box = { x: width * 0.17, y: height * 0.14, width: width * 0.68, height: height * 0.33 };
  pasteLabel(ctx, box, palette.ground, 26);
  const accent = press.with(legible(palette.ground, [main, palette.second, palette.ink]));
  accent.stamp((c) => {
    c.lineWidth = 5;
    c.beginPath();
    c.roundRect(box.x + 18, box.y + 18, box.width - 36, box.height - 36, 14);
    c.stroke();
  });
  const ink = press.with(palette.ink);
  // Two lines to write on, filled in with what is known.
  const inner = inset(box, 50, 48);
  const lines = [words.date, words.author ?? words.category].filter((line) => line !== undefined);
  let y = inner.y + inner.height;
  for (const line of lines.toReversed()) {
    accent.rule(inner.x, y - 3, inner.width, 2.5);
    ink.set(
      line,
      ITALIC,
      { ...inner, y: y - 46, height: 40 },
      { max: 36, min: 24, align: 'left', valign: 'bottom' },
    );
    y -= 58;
  }
  titleBlock(ink, design, { ...inner, height: y - inner.y - 10 }, titleStyle(design, false), {
    max: 120,
    lines: 5,
    align: 'left',
    author: false,
    accent,
  });
  yield;
  const relief = press.with(shift(blind(main), main, 1.35));
  const below = box.y + box.height;
  stampEmblem(
    relief,
    design.emblem,
    box.x + box.width / 2,
    below + (height - below) / 2,
    width * 0.15,
    pictures.icon,
  );
}

function* memo({ ctx, press, design, width, height, pictures }: Panel): Steps {
  const { palette, habit, words } = design;
  const margin = width * 0.085;
  const edge = width * 0.11;
  // Squared paper, very faint, behind a coloured edge.
  const paper = habit < 0.35 ? palette.ground : palette.accent;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = tone(paper, levelOf(paper) > 0.2 ? -0.035 : 0.035);
  for (let x = edge; x < width; x += 50) ctx.fillRect(x, 0, 2, height);
  for (let y = 0; y < height; y += 50) ctx.fillRect(edge, y, width - edge, 2);
  ctx.fillStyle = habit < 0.35 ? palette.accent : palette.second;
  ctx.fillRect(0, 0, edge, height);
  yield;
  const ink = press.with(legible(paper, [palette.ink, palette.ground]));
  const accent = press.with(
    legible(paper, [palette.accent, palette.second, palette.third, ink.color]),
  );
  const box = {
    x: edge + margin * 0.8,
    y: height * 0.075,
    width: width - edge - margin * 1.6,
    height: height * 0.5,
  };
  accent.rule(box.x, box.y - 30, box.width, 12);
  const end = titleBlock(ink, design, { ...box, y: box.y + 26 }, titleStyle(design, false), {
    max: 270,
    align: 'left',
    lines: 7,
    author: false,
    accent,
  }).bottom;
  const facts = [words.category, words.author, words.date].filter((fact) => fact !== undefined);
  let y = height - margin;
  for (const fact of facts.toReversed()) {
    accent.rule(box.x, y, box.width, 3);
    ink.set(
      fact,
      { font: 'Jacket Sans' },
      { ...box, y: y - 52, height: 42 },
      { max: 36, min: 24, align: 'left', valign: 'bottom' },
    );
    y -= 68;
  }
  const radius = Math.min(width * 0.16, (y - end) * 0.36);
  if (radius > 34)
    stampEmblem(accent, design.emblem, box.x + radius, y - 40 - radius, radius, pictures.icon);
}

function* wrapper({ press, design, width, height, pictures }: Panel): Steps {
  const { habit, palette } = design;
  const outer = inset({ x: 0, y: 0, width, height }, width * 0.075);
  const box = { ...outer, x: outer.x + width * 0.015, width: outer.width - width * 0.015 };
  press.frame(box, 4);
  if (habit > 0.5) press.frame(inset(box, 13), 9);
  yield;
  const inner = inset(box, 74, 84);
  const accent = press.with(legible(palette.accent, [palette.second, press.color], 3));
  const end = titleBlock(press, design, { ...inner, height: height * 0.46 }, titleStyle(design), {
    max: 190,
    small: authorStyle(design),
    accent,
  }).bottom;
  const foot = box.y + box.height - 84;
  press.set(imprint(design), CAPS, { ...inner, y: foot, height: 32 }, { max: 27, whole: true });
  const space = foot - 40 - (end + 60);
  const radius = Math.min(width * 0.14, space * 0.4);
  if (radius > 30)
    stampEmblem(
      accent,
      design.emblem,
      box.x + box.width / 2,
      end + 60 + space / 2,
      radius,
      pictures.icon,
    );
}

/* Pictures */

function* picture(panel: Panel): Steps {
  const { ctx, press, design, width, height, pictures } = panel;
  const { art, palette, words, habit, whim } = design;
  if (!art) return;
  const at: Rect = {
    x: art.area.x * width,
    y: art.area.y * height,
    width: art.area.width * width,
    height: art.area.height * height,
  };
  const margin = width * 0.075;
  const inner = width - 2 * margin;
  const show = () => drawPicture(ctx, art, pictures.art, at, design);
  const small = authorStyle(design);
  const style = titleStyle(design);
  const accent = press.with(legible(palette.accent, [palette.second, press.color], 3.5));

  switch (art.layout) {
    case 'whole':
      yield* show();
      return;

    case 'wash': {
      yield* show();
      yield;
      const box = inset(at, margin);
      const ink = press.with(palette.ink);
      if (habit < 0.5) {
        // A window of paper in the colour.
        const window = { x: margin, y: margin, width: inner, height: height * 0.46 };
        const set = (on: Press) =>
          titleBlock(on, design, inset(window, 60, 70), style, {
            max: 210,
            align: 'left',
            accent: on.with(legible(palette.ground, [palette.accent, palette.ink])),
            small,
          });
        const { bottom } = set(ink.rehearsal());
        pasteLabel(ctx, { ...window, height: bottom - window.y + 85 }, palette.ground);
        set(ink);
        const veil = veilFor(panel, {
          x: margin,
          y: height - margin - 60,
          width: inner,
          height: 60,
        });
        press.with(veil.ink).set(
          imprint(design),
          CAPS,
          { ...box, y: height - margin - 34, height: 34 },
          {
            max: 28,
            align: 'left',
            valign: 'bottom',
            whole: true,
          },
        );
        const radius = width * 0.12;
        const at = [width - margin - radius, height - margin - radius] as const;
        const under = veilFor(panel, {
          x: at[0] - radius,
          y: at[1] - radius,
          width: 2 * radius,
          height: 2 * radius,
        });
        stampEmblem(press.with(under.ink), design.emblem, ...at, radius, pictures.icon);
      } else {
        const text = { x: margin, y: margin * 1.1, width: inner, height: height * 0.56 };
        const veil = veilFor(panel, { x: 0, y: 0, width, height });
        if (veil.alpha > 0) {
          ctx.globalAlpha = veil.alpha;
          ctx.fillStyle = veil.color;
          ctx.fillRect(0, 0, width, height);
          ctx.globalAlpha = 1;
        }
        const on = press.with(veil.ink);
        titleBlock(on, design, text, style, {
          max: 330,
          align: 'left',
          lines: 7,
          small,
          author: false,
        });
        const radius = width * 0.1;
        stampEmblem(
          on,
          design.emblem,
          width - margin - radius,
          height - margin - radius,
          radius,
          pictures.icon,
        );
        on.set(
          words.author ?? words.date ?? words.category,
          small,
          { x: margin, y: height - margin - 80, width: inner - 2 * radius - 40, height: 80 },
          {
            max: small.capitals ? 40 : 76,
            min: FINE_PRINT,
            align: 'left',
            valign: 'bottom',
          },
        );
      }
      return;
    }

    case 'bleed': {
      yield* show();
      yield;
      if (whim < 0.4) {
        // A label let into the picture, where it hides least.
        const high = height * (words.subtitle || words.kicker ? 0.3 : 0.25);
        const box = { x: width * 0.12, y: height * 0.09, width: width * 0.76, height: high };
        printLabel(press, design, box);
        return;
      }
      const deep = height * 0.44;
      const text = { x: margin, y: margin, width: inner, height: deep - margin * 1.6 };
      const veil = veilFor(panel, { x: 0, y: 0, width, height: deep });
      if (veil.alpha > 0) {
        // Even behind the text, then fading out below it.
        const fade = ctx.createLinearGradient(0, 0, 0, deep * 1.45);
        const opaque = (alpha: number) =>
          `${veil.color}${Math.round(alpha * 255)
            .toString(16)
            .padStart(2, '0')}`;
        fade.addColorStop(0, opaque(veil.alpha));
        fade.addColorStop(0.66, opaque(veil.alpha));
        fade.addColorStop(1, opaque(0));
        ctx.fillStyle = fade;
        ctx.fillRect(0, 0, width, deep * 1.45);
      }
      titleBlock(press.with(veil.ink), design, text, style, { max: 250, align: 'left', small });
      return;
    }

    case 'panel': {
      yield* show();
      yield;
      press.with(palette.second).rule(0, at.y - 12, width, 12);
      titleBlock(
        press,
        design,
        { x: margin, y: margin, width: inner, height: at.y - margin * 1.9 },
        style,
        {
          max: 240,
          align: 'left',
          accent,
          small,
        },
      );
      return;
    }

    case 'band': {
      yield* show();
      yield;
      for (const y of [at.y - 20, at.y + at.height + 13]) press.rule(0, y, width, 7);
      const low = at.y > height * 0.3;
      const box = low
        ? { x: margin, y: margin * 1.1, width: inner, height: at.y - margin * 2.2 }
        : {
            x: margin,
            y: at.y + at.height + margin * 0.95,
            width: inner,
            height: height * 0.8 - at.y - at.height - margin,
          };
      const end = titleBlock(press, design, box, style, {
        max: 230,
        align: low ? 'left' : 'center',
        accent,
        small,
      }).bottom;
      if (!low) {
        const foot = height - margin - 34;
        press.set(
          imprint(design),
          CAPS,
          { x: margin, y: foot, width: inner, height: 34 },
          { max: 27, whole: true },
        );
        const space = foot - 30 - (end + 40);
        const radius = Math.min(width * 0.1, space * 0.42);
        if (radius > 32)
          stampEmblem(
            accent,
            design.emblem,
            width / 2,
            end + 40 + space / 2,
            radius,
            pictures.icon,
          );
      }
      return;
    }

    case 'plate': {
      // The print lies in a panel that was pressed into the cloth to receive it.
      const sunk = inset(at, -16);
      press.with(blind(palette.accent)).fill(sunk);
      yield* show();
      press.frame(inset(at, -28), 5);
      yield;
      const low = at.y > height * 0.35;
      const box = low
        ? { x: margin, y: margin * 1.1, width: inner, height: at.y - margin * 2 }
        : {
            x: margin,
            y: at.y + at.height + margin,
            width: inner,
            height: height - at.y - at.height - margin * 2.4 - 40,
          };
      titleBlock(press, design, box, style, { max: 170, accent, small });
      press.set(
        imprint(design),
        CAPS,
        { x: margin, y: height - margin - 20, width: inner, height: 32 },
        {
          max: 26,
          valign: 'bottom',
          whole: true,
        },
      );
    }
  }
}
