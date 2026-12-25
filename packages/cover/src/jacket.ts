import type { ShelfBook } from '@turner/core';
import { contrast, luminance, parseHex } from './color.ts';
import { designCover, fontsOf, type CoverDesign, type DesignOptions } from './design.ts';
import { loadFonts, type JacketFont } from './fonts.ts';
import { loadBookImages, loadCoverImage, type LoadOptions } from './image.ts';
import { fitTitle, opticalLeading, wrapEvenly, type Measure, type TitleFit } from './lines.ts';
import { paletteFromPixels, paletteFromTitle } from './palette.ts';
import { paintSteps, type PaintOptions, type PanelName } from './paint.ts';
import { drawMark, drawPattern } from './pattern.ts';
import { inSlices } from './steps.ts';
import { weave } from './weave.ts';
import type {
  JacketArt,
  JacketCanvas,
  JacketPainting,
  JacketPalette,
  JacketSize,
  JacketSpec,
} from './spec.ts';

type Context = OffscreenCanvasRenderingContext2D;

/** Boards for a 5.6 × 8.5 in page with a 3 mm square, and a spine for about 350 pages. */
const DEFAULT_SIZE: JacketSize = { width: 14.5, height: 22.2, spine: 3 };

/** Least contrast for the author's name where it is printed over the painting. */
const MIN_NAME_CONTRAST = 4;

/** Reads a JSON spec, resolving the painting against the location of the file. */
export async function loadJacketSpec(url: string): Promise<JacketSpec> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
  const spec = (await response.json()) as JacketSpec;
  if (spec.painting) spec.painting.src = new URL(spec.painting.src, response.url).href;
  return spec;
}

export interface CoverOptions extends DesignOptions, LoadOptions {
  pixelsPerCm?: number;
}

/**
 * Designs and draws the cover of any book. Pictures that cannot be had, for whatever reason, are done without.
 * The work is cut into slices short enough to run beside an animation, in a window or a worker.
 */
export async function composeCover(
  book: ShelfBook,
  options: CoverOptions = {},
): Promise<JacketArt> {
  const { pixelsPerCm, signal, maxSize, renew, renewIcon } = options;
  const images = await loadBookImages(book, {
    ...(signal && { signal }),
    ...(maxSize && { maxSize }),
    renew,
    renewIcon,
  });
  const spec = designCover(book, images.art, options);
  try {
    return await printDesign(spec, spec.design!, images, pixelsPerCm);
  } finally {
    images.art?.bitmap.close();
    images.icon?.bitmap.close();
  }
}

/** Designs a jacket and draws its front, spine and back. */
export async function composeJacket(spec: JacketSpec): Promise<JacketArt> {
  if (spec.design) return composeDesign(spec, spec.design);
  const [painting] = await Promise.all([
    spec.painting ? loadImage(spec.painting.src) : undefined,
    loadFonts(['Jacket Display', 'Jacket Subhead', 'Jacket Text', 'Jacket Text Italic']),
  ]);
  const derived = painting
    ? paletteFromPixels(thumbnail(painting))
    : paletteFromTitle(spec.title.replaceAll('\n', ' '));
  const palette: JacketPalette = { ...derived, ...spec.palette };
  const size = { ...DEFAULT_SIZE, ...spec.size };
  const scale = spec.pixelsPerCm ?? 96;
  const panel = (width: number) =>
    new OffscreenCanvas(Math.round(width * scale), Math.round(size.height * scale));

  const art: JacketArt = {
    front: drawFront(panel(size.width), spec, palette, painting),
    spine: drawSpine(panel(size.spine), spec, palette),
    back: drawBack(panel(size.width), spec, palette),
    palette,
    clothColor: palette.accent,
    endpaperColor: palette.endpaper,
  };
  painting?.close();
  return art;
}

async function composeDesign(spec: JacketSpec, design: CoverDesign): Promise<JacketArt> {
  const [art, icon] = await Promise.all([
    design.art && loadCoverImage(design.art.src),
    'url' in design.emblem ? loadCoverImage(design.emblem.url, { maxSize: 256 }) : undefined,
  ]);
  const printable = design.art && !art ? (spec.fallback ?? design) : design;
  try {
    return await printDesign(spec, printable, { art, icon });
  } finally {
    art?.bitmap.close();
    icon?.bitmap.close();
  }
}

/** Gives a front of about 2130 px high. */
const PIXELS_PER_CM = 96;

async function printDesign(
  { size: given, pixelsPerCm }: JacketSpec,
  design: CoverDesign,
  images: PaintOptions,
  scale = pixelsPerCm ?? PIXELS_PER_CM,
): Promise<JacketArt> {
  // A typeface that does not load is replaced by one that the system has.
  await loadFonts(fontsOf(design)).catch(() => undefined);
  const { width, height, spine } = { ...DEFAULT_SIZE, ...given };
  const size = { width, height, thickness: spine };
  const draw = async (name: PanelName) => {
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round((name === 'spine' ? spine : width) * scale)),
      Math.round(height * scale),
    );
    const area = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    const ctx = contextOf(canvas);
    await inSlices(paintSteps(name, ctx, area, design, size, images));
    weave(ctx, name, design, scale);
    return canvas;
  };
  return {
    front: await draw('front'),
    spine: await draw('spine'),
    back: await draw('back'),
    palette: design.palette,
    clothColor: design.palette.accent,
    endpaperColor: design.palette.endpaper,
    design,
  };
}

function drawFront(
  canvas: JacketCanvas,
  spec: JacketSpec,
  palette: JacketPalette,
  painting: ImageBitmap | undefined,
): JacketCanvas {
  const ctx = contextOf(canvas);
  const { width, height } = canvas;
  const margin = width * 0.052;
  ctx.fillStyle = palette.ground;
  ctx.fillRect(0, 0, width, height);

  const title = setTitle(spec.title, {
    width: width - 2 * margin,
    height: height * 0.37,
    maxSize: height * 0.27,
    maxLines: 4,
  });
  ctx.fillStyle = palette.accent;
  const titleFoot = drawTitle(ctx, title, margin, margin);

  const nameSize = width * 0.068;
  // A descender on the last line may use part of the margin beneath it, but not cross it.
  let plateTop = Math.round(titleFoot + Math.max(margin, title.descent + margin * 0.6));
  let plate = { x: 0, y: plateTop, width, height: height - plateTop };
  const nameBox = { x: margin, y: plateTop + margin, width: 0, height: nameSize * 0.7 };
  ctx.font = font('Jacket Subhead', nameSize);
  nameBox.width = ctx.measureText(spec.author).width;

  let nameColor: string | undefined;
  if (painting) {
    drawPainting(ctx, painting, spec.painting!, plate);
    nameColor = legibleColor(ctx, nameBox, [palette.paper, palette.ink]);
  }
  if (!nameColor) {
    // No quiet passage for the name: it goes above the plate instead.
    ctx.fillStyle = palette.ground;
    ctx.fillRect(plate.x, plate.y, plate.width, plate.height);
    nameBox.y = plateTop;
    plateTop = Math.round(plateTop + nameBox.height + margin);
    plate = { x: 0, y: plateTop, width, height: height - plateTop };
    if (painting) drawPainting(ctx, painting, spec.painting!, plate);
    else drawPattern(ctx, plate, spec.title, palette);
    nameColor = palette.ink;
  }
  ctx.fillStyle = nameColor;
  ctx.font = font('Jacket Subhead', nameSize);
  ctx.fillText(spec.author, nameBox.x, nameBox.y + nameBox.height);
  return canvas;
}

/** Reads from head to foot, so that it is upright when the book lies face up. */
function drawSpine(canvas: JacketCanvas, spec: JacketSpec, palette: JacketPalette): JacketCanvas {
  const ctx = contextOf(canvas);
  const { width, height } = canvas;
  const margin = height * 0.034;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, width, height);

  const markWidth = Math.min(width * 0.34, height * 0.06);
  drawMark(ctx, width / 2, height - margin, markWidth, palette.paper);

  const nameSize = Math.min(width * 0.32, height * 0.052);
  ctx.font = font('Jacket Subhead', nameSize);
  const nameLength = ctx.measureText(spec.author).width;
  const nameEnd = height - margin - markWidth - margin;
  const titleLength = nameEnd - nameLength - margin * 1.4 - margin;
  const title = setTitle(spec.title, {
    width: titleLength,
    height: width * 0.52,
    maxSize: height * 0.13,
    maxLines: 3,
  });

  ctx.save();
  ctx.rotate(Math.PI / 2);
  // Now +x runs down the spine and +y from its right edge to its left.
  ctx.fillStyle = palette.paper;
  drawTitle(ctx, title, margin, -(width + title.inkHeight) / 2);
  ctx.font = font('Jacket Subhead', nameSize);
  const single = title.lines.length === 1;
  // Beside a single line the name shares its baseline; beside several it is centred.
  const capHeight = nameSize * 0.7;
  const baseline = single ? -(width - title.inkHeight) / 2 : -(width - capHeight) / 2;
  ctx.fillText(spec.author, nameEnd - nameLength, baseline);
  ctx.restore();
  return canvas;
}

function drawBack(canvas: JacketCanvas, spec: JacketSpec, palette: JacketPalette): JacketCanvas {
  const ctx = contextOf(canvas);
  const { width, height } = canvas;
  const margin = width * 0.085;
  const measure = width - 2 * margin;
  if (!spec.painting && !spec.back) {
    drawPattern(ctx, { x: 0, y: 0, width, height }, spec.title, palette);
    return canvas;
  }
  ctx.fillStyle = palette.ground;
  ctx.fillRect(0, 0, width, height);

  const paragraph = (text: string, family: JacketFont, size: number, leading: number) => {
    ctx.font = font(family, size);
    return { size, leading, font: ctx.font, lines: wrapEvenly(text, widthIn(ctx), measure) };
  };
  const write = (block: ReturnType<typeof paragraph>, top: number, hang = 0) => {
    ctx.font = block.font;
    let baseline = top + block.size * 0.7;
    block.lines.forEach((line, i) => {
      ctx.fillText(line, margin - (i === 0 ? hang : 0), baseline);
      baseline += block.leading;
    });
    return baseline - block.leading;
  };

  let y = margin;
  const { epigraph, blurb = [], credit } = spec.back ?? {};
  if (epigraph) {
    const size = width * 0.088;
    const block = paragraph(epigraph, 'Jacket Subhead', size, size * 1.07);
    ctx.fillStyle = palette.accent;
    const hang = /^[“‘"']/.test(epigraph) ? ctx.measureText(epigraph[0]!).width : 0;
    y = write(block, y, hang) + margin;
  }

  const textSize = width * 0.0315;
  ctx.fillStyle = palette.ink;
  for (const text of blurb) {
    y = write(paragraph(text, 'Jacket Text', textSize, textSize * 1.42), y) + textSize * 1.42;
  }

  const foot = height - margin;
  const markWidth = width * 0.072;
  drawMark(ctx, width - margin - markWidth / 2, foot, markWidth, palette.accent);
  if (credit) {
    const size = width * 0.0225;
    ctx.font = font('Jacket Text Italic', size);
    const lines = wrapEvenly(credit, widthIn(ctx), measure * 0.7);
    lines.forEach((line, i) =>
      ctx.fillText(line, margin, foot - (lines.length - 1 - i) * size * 1.35),
    );
  }
  return canvas;
}

interface SetTitle extends TitleFit {
  leading: number;
  /** Top of the tallest letter on the first line to the last baseline. */
  inkHeight: number;
  /** Depth of the last line's descenders. */
  descent: number;
}

function setTitle(
  title: string,
  box: { width: number; height: number; maxSize: number; maxLines: number },
): SetTitle {
  const ctx = scratch(1, 1);
  ctx.font = font('Jacket Display', 100);
  const inkWidth: Measure = (line) => {
    const m = ctx.measureText(line);
    return (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / 100;
  };
  const fit = fitTitle(title, inkWidth, box, 0.8);
  const ascent = ctx.measureText(fit.lines[0]!).actualBoundingBoxAscent / 100;
  let leading = 0;
  for (let i = 1; i < fit.lines.length; i++) {
    leading = Math.max(leading, tightLeading(fit.lines[i - 1]!, fit.lines[i]!));
  }
  const height = ascent + leading * (fit.lines.length - 1);
  // The fit assumed a leading; descenders that collide can make the real one larger.
  const size = Math.min(fit.size, box.height / height);
  const descent = Math.max(0, ctx.measureText(fit.lines.at(-1)!).actualBoundingBoxDescent / 100);
  return {
    lines: fit.lines,
    size,
    leading: leading * size,
    inkHeight: height * size,
    descent: descent * size,
  };
}

/** Draws from the top of the ink, with the ink of every line flush at `x`; returns the last baseline. */
function drawTitle(ctx: Context, title: SetTitle, x: number, top: number): number {
  ctx.font = font('Jacket Display', title.size);
  const last = top + title.inkHeight;
  title.lines.forEach((line, i) => {
    const baseline = last - (title.lines.length - 1 - i) * title.leading;
    ctx.fillText(line, x + ctx.measureText(line).actualBoundingBoxLeft, baseline);
  });
  return last;
}

/** Optical leading of two display lines, as a multiple of the size. */
function tightLeading(upper: string, lower: string): number {
  const em = 100;
  const measuring = scratch(1, 1);
  measuring.font = font('Jacket Display', em);
  const width = Math.ceil(
    Math.max(measuring.measureText(upper).width, measuring.measureText(lower).width) + em,
  );
  const baseline = Math.round(em * 1.2);
  const profile = (line: string, side: 'above' | 'below') => {
    const ctx = scratch(width, em * 2);
    ctx.font = font('Jacket Display', em);
    ctx.fillText(line, ctx.measureText(line).actualBoundingBoxLeft, baseline);
    const { data } = ctx.getImageData(0, 0, width, em * 2);
    return Array.from({ length: width }, (_, x) => {
      for (let step = 0; step < em * 2; step++) {
        const y = side === 'above' ? step : em * 2 - 1 - step;
        if (data[(y * width + x) * 4 + 3]! > 64) {
          return side === 'above' ? baseline - y : y + 1 - baseline;
        }
      }
      return -Infinity;
    });
  };
  const tight = opticalLeading(profile(upper, 'below'), profile(lower, 'above'), em * 0.055) / em;
  return Math.max(tight, 0.79);
}

function drawPainting(
  ctx: Context,
  image: ImageBitmap,
  { focus = { x: 0.5, y: 0.4 }, place = { x: 0.5, y: 0.4 }, span = 1 }: JacketPainting,
  area: { x: number; y: number; width: number; height: number },
) {
  const aspect = area.height / area.width;
  const width = Math.min(span * image.width, image.height / aspect);
  const height = width * aspect;
  const within = (v: number, limit: number) => Math.min(Math.max(v, 0), limit);
  const x = within(focus.x * image.width - place.x * width, image.width - width);
  const y = within(focus.y * image.height - place.y * height, image.height - height);
  ctx.drawImage(image, x, y, width, height, area.x, area.y, area.width, area.height);
}

/** The first colour that stands out from nearly all of what is already drawn in a box. */
function legibleColor(
  ctx: Context,
  box: { x: number; y: number; width: number; height: number },
  colors: string[],
): string | undefined {
  const { data } = ctx.getImageData(
    Math.floor(box.x),
    Math.floor(box.y),
    Math.ceil(box.width),
    Math.ceil(box.height),
  );
  const levels: number[] = [];
  for (let i = 0; i < data.length; i += 16) {
    levels.push(luminance([data[i]!, data[i + 1]!, data[i + 2]!]));
  }
  levels.sort((a, b) => a - b);
  const extremes = [0.05, 0.95].map((q) => levels[Math.floor(q * (levels.length - 1))]!);
  return colors.find((color) => {
    const own = luminance(parseHex(color));
    return extremes.every((level) => contrast(own, level) >= MIN_NAME_CONTRAST);
  });
}

async function loadImage(src: string): Promise<ImageBitmap> {
  const response = await fetch(src);
  if (!response.ok) throw new Error(`Could not load the painting ${src}: ${response.status}`);
  return createImageBitmap(await response.blob());
}

function thumbnail(image: ImageBitmap): Uint8ClampedArray {
  const width = 64;
  const height = Math.max(1, Math.round((width * image.height) / image.width));
  const ctx = scratch(width, height);
  ctx.drawImage(image, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

const font = (family: JacketFont, size: number) => `${size}px "${family}"`;

const widthIn =
  (ctx: Context): Measure =>
  (line) =>
    ctx.measureText(line).width;

const scratch = (width: number, height: number) =>
  contextOf(new OffscreenCanvas(width, height), true);

function contextOf(canvas: JacketCanvas, willReadFrequently = false): Context {
  const ctx = canvas.getContext('2d', { willReadFrequently });
  if (!ctx) throw new Error('2D canvas is unavailable');
  ctx.imageSmoothingQuality = 'high';
  ctx.fontKerning = 'normal';
  return ctx;
}
