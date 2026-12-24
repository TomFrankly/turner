import { contrast, luminance, parseHex, type Rgb } from './color.ts';
import { legible, levelOf, TEXT_CONTRAST, type ArtPlacement, type CoverDesign } from './design.ts';
import type { Panel } from './fronts.ts';
import type { CoverImage } from './image.ts';
import type { Context2D, Rect } from './press.ts';
import { finish, type Steps } from './steps.ts';
import { refit, type Crop } from './study.ts';

/** Dots per centimetre of a screened picture. */
const SCREEN = 9;

/** Draws the part of a picture that belongs in a box, or its colours where the picture is not at hand. */
export function* drawPicture(
  ctx: Context2D,
  art: ArtPlacement,
  image: CoverImage | undefined,
  box: Rect,
  design: CoverDesign,
  /** For the other panels of a wrap: how far left of the crop to look, in widths of the crop. */
  shift = 0,
): Steps {
  if (!image) {
    washWith(ctx, art.strip, box);
    return;
  }
  const { bitmap } = image;
  const crop = shift
    ? { ...art.crop, x: art.crop.x + shift * art.crop.width }
    : refit(art.crop, bitmap, box.width / box.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.width, box.height);
  ctx.clip();
  if (art.treatment === 'screen') {
    yield* screen(ctx, bitmap, crop, box, design, shift !== 0);
  } else {
    ctx.imageSmoothingQuality = 'high';
    drawMirrored(ctx, bitmap, crop, box);
  }
  ctx.restore();
}

/** Beyond its left and right edges the picture goes on as its own reflection, so that a wrap never runs out. */
function drawMirrored(ctx: Context2D, image: ImageBitmap, crop: Crop, box: Rect): void {
  const scale = box.width / crop.width;
  for (let tile = Math.floor(crop.x); tile < crop.x + crop.width; tile++) {
    const from = Math.max(crop.x, tile);
    const to = Math.min(crop.x + crop.width, tile + 1);
    if (to - from < 1e-6) continue;
    const mirrored = Math.abs(tile % 2) === 1;
    const sx = (mirrored ? tile + 1 - to : from - tile) * image.width;
    const x = box.x + (from - crop.x) * scale;
    const width = (to - from) * scale;
    ctx.save();
    if (mirrored) {
      ctx.translate(2 * x + width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(
      image,
      Math.min(sx, image.width - 1),
      crop.y * image.height,
      Math.max(0.5, (to - from) * image.width),
      crop.height * image.height,
      x,
      box.y,
      width,
      box.height,
    );
    ctx.restore();
  }
}

function washWith(ctx: Context2D, strip: readonly string[], box: Rect): void {
  const wash = ctx.createLinearGradient(box.x, 0, box.x + box.width, 0);
  strip.forEach((color, i) => wash.addColorStop((i + 0.5) / strip.length, color));
  ctx.fillStyle = wash;
  ctx.fillRect(box.x, box.y, box.width, box.height);
}

/**
 * Prints a picture as a halftone: dots of one ink on a screen turned by 45 degrees, larger where the picture is
 * darker. It needs only one sample a dot, so it is sharp however coarse the picture is.
 */
function* screen(
  ctx: Context2D,
  image: ImageBitmap,
  crop: Crop,
  box: Rect,
  design: CoverDesign,
  wrapped: boolean,
): Steps {
  const { palette } = design;
  const cell = 100 / SCREEN;
  const columns = Math.ceil(box.width / cell);
  const rows = Math.ceil(box.height / cell);
  // A panel to the left of the front is counted from its right edge, where the dots have to meet.
  const left = wrapped ? box.x + box.width - columns * cell : box.x;
  const whole: Crop = {
    ...crop,
    x: crop.x + ((left - box.x) / box.width) * crop.width,
    width: (crop.width * columns * cell) / box.width,
    height: Math.min(1 - crop.y, (crop.height * rows * cell) / box.height),
  };
  const levels = levelsOf(columns, rows, (ctx, to) => drawMirrored(ctx, image, whole, to));
  // All panels share the range of the whole picture.
  const range = levelsOf(32, 32, (ctx, to) =>
    drawMirrored(ctx, image, { x: 0, y: 0, width: 1, height: 1 }, to),
  ).sort();
  const low = range[Math.floor(range.length * 0.02)]!;
  const high = Math.max(low + 0.08, range[Math.floor(range.length * 0.98)]!);
  // Exposed so that half of the picture is lighter than half ink.
  const middle = Math.min(0.85, Math.max(0.15, (range[range.length >> 1]! - low) / (high - low)));
  const gamma = Math.log(0.5) / Math.log(middle);

  ctx.fillStyle = palette.ground;
  ctx.fillRect(box.x, box.y, box.width, box.height);
  ctx.fillStyle = legible(palette.ground, [palette.accent, palette.second, palette.ink]);
  yield;
  ctx.beginPath();
  for (let row = 0; row <= rows * 2; row++) {
    // The path is filled in one go, or the joints between its parts would show.
    if (row % 12 === 11) yield;
    for (let column = 0; column <= columns; column++) {
      const x = column + (row % 2) / 2;
      const y = row / 2;
      const sx = Math.min(columns - 1, Math.floor(x));
      const sy = Math.min(rows - 1, Math.floor(y));
      const level = (levels[sy * columns + sx]! - low) / (high - low);
      const dark = 1 - Math.min(1, Math.max(0, level)) ** gamma;
      // At 0.56 of a cell the dots of the two interlaced grids just close up.
      const r = Math.sqrt(dark) * 0.56 * cell;
      if (r < cell * 0.06) continue;
      const [cx, cy] = [left + x * cell, box.y + y * cell];
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
  }
  ctx.fill();
}

/** Perceived lightness, near enough, of a small drawing. */
function levelsOf(
  columns: number,
  rows: number,
  draw: (ctx: Context2D, box: Rect) => void,
): Float32Array {
  const ctx = new OffscreenCanvas(columns, rows).getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  draw(ctx, { x: 0, y: 0, width: columns, height: rows });
  const { data } = ctx.getImageData(0, 0, columns, rows);
  const levels = new Float32Array(columns * rows);
  for (let i = 0; i < levels.length; i++) {
    // Samples that lie largely beyond the edge of the picture repeat the last one within it.
    levels[i] =
      i > 0 && data[i * 4 + 3]! < 200
        ? levels[i % columns ? i - 1 : Math.max(0, i - columns)]!
        : Math.sqrt(luminance([data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!]));
  }
  return levels;
}

export interface Veil {
  /** Of the lettering. */
  ink: string;
  /** Of the tint laid between picture and lettering, and how dense it has to be. */
  color: string;
  alpha: number;
}

/** Chooses the ink for lettering over a part of a front's picture, and the tint that makes it legible. */
export function veilFor({ design, width, height, pictures }: Panel, box: Rect): Veil {
  const { art, palette } = design;
  const SIDE = 24;
  const ctx = new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true })!;
  ctx.scale(SIDE / box.width, SIDE / box.height);
  ctx.translate(-box.x, -box.y);
  finish(drawPicture(ctx, art!, pictures.art, { x: 0, y: 0, width, height }, design));
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE);
  const colors: Rgb[] = [];
  for (let i = 0; i < data.length; i += 4) colors.push([data[i]!, data[i + 1]!, data[i + 2]!]);
  return thinnestVeil(colors, palette);
}

/** Of light lettering on a dark tint and dark on a light one, the pair that hides less of the picture. */
export function thinnestVeil(
  colors: readonly Rgb[],
  { accent, ground, ink }: Pick<CoverDesign['palette'], 'accent' | 'ground' | 'ink'>,
): Veil {
  const dark = levelOf(accent) < 0.12 ? accent : ink;
  const pairs = [
    { ink: ground, color: dark },
    { ink, color: ground },
  ];
  const veils = pairs.map((pair) => {
    const target = levelOf(pair.ink);
    const tint = parseHex(pair.color);
    const readable = (alpha: number) => {
      const levels = colors
        .map((rgb) =>
          contrast(target, luminance(rgb.map((v, k) => v * (1 - alpha) + tint[k]! * alpha) as Rgb)),
        )
        .sort((a, b) => a - b);
      return levels[Math.floor(levels.length * 0.03)]! >= TEXT_CONTRAST;
    };
    let alpha = 0;
    while (alpha < 0.94 && !readable(alpha)) alpha += 0.05;
    return { ...pair, alpha: Math.min(0.94, alpha) };
  });
  return veils[1]!.alpha < veils[0]!.alpha - 0.1 ? veils[1]! : veils[0]!;
}
