import type { BookSize } from '@turner/core';
import { legible, levelOf, type CoverDesign } from './design.ts';
import { stampEmblem } from './emblem.ts';
import {
  clipped,
  clothCorners,
  frontSteps,
  QUARTER,
  sideInks,
  tone,
  UNIT,
  type Panel,
  type Pictures,
} from './fronts.ts';
import { printPaper } from './papers.ts';
import { drawMark } from './pattern.ts';
import { drawPicture } from './picture.ts';
import { Press, type Context2D, type Rect } from './press.ts';
import { randomFrom } from './random.ts';
import { spineSteps } from './spines.ts';
import { finish, type Steps } from './steps.ts';

/**
 * Paints a design into any part of any canvas. Nothing here waits: load the typefaces with `loadFonts` and the
 * pictures with `loadBookImages` first. Without the pictures, a design shows their colours.
 */
export interface PaintOptions extends Pictures {
  /** Marks gold leaf with this alpha, for a renderer that makes metal of it. By default it is only a colour. */
  leafAlpha?: number;
}

export type PanelName = 'front' | 'spine' | 'back';

/** One panel in short steps. `area` is in pixels of the canvas, and may be squeezed. */
export function* paintSteps(
  name: PanelName,
  ctx: Context2D,
  area: Rect,
  design: CoverDesign,
  size: BookSize,
  { leafAlpha = 1, art, icon }: PaintOptions = {},
): Steps {
  const width = (name === 'spine' ? size.thickness : size.width) * UNIT;
  const height = size.height * UNIT;
  const { palette, gilt, seed } = design;
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.width, area.height);
  ctx.clip();
  ctx.translate(area.x, area.y);
  ctx.scale(area.width / width, area.height / height);
  const panel: Panel = {
    ctx,
    design,
    size,
    width,
    height,
    press: new Press(ctx, palette.paper, gilt, leafAlpha),
    // Front and back continue one sheet of paper; the spine is cut from another part of it.
    random: randomFrom(seed),
    pictures: { art, icon },
  };
  yield* { front: frontSteps, spine: spineSteps, back: backSteps }[name](panel);
  ctx.restore();
}

type Paint = (
  ctx: Context2D,
  area: Rect,
  design: CoverDesign,
  size: BookSize,
  options?: PaintOptions,
) => void;

export const paintFront: Paint = (...args) => finish(paintSteps('front', ...args));
export const paintSpine: Paint = (...args) => finish(paintSteps('spine', ...args));
export const paintBack: Paint = (...args) => finish(paintSteps('back', ...args));

function* backSteps(panel: Panel): Steps {
  const { ctx, press, design, size, width, height, random, pictures } = panel;
  const { palette, front, art } = design;
  const pale = front.layout === 'ruled' && levelOf(palette.accent) > 0.5;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, width, height);
  if (front.layout === 'papered') {
    yield* clipped(ctx, { x: 0, y: 0, width: width * (1 - QUARTER), height }, (w, h) =>
      printPaper(front.pattern, ctx, w, h, sideInks(design), random),
    );
    if (design.habit > 0.6) clothCorners(ctx, palette.accent, width, height, true);
    if (design.gilt) press.fill({ x: width * (1 - QUARTER) + 5, y: 0, width: 4, height });
    return;
  }
  if (art?.layout === 'band') {
    const box = { x: 0, y: art.area.y * height, width, height: art.area.height * height };
    const strip = { ...art, strip: art.strip.slice(0, 1) };
    yield* drawPicture(ctx, strip, pictures.art, box, design, -(1 + size.thickness / size.width));
    for (const y of [box.y - 20, box.y + box.height + 13]) press.rule(0, y, width, 7);
    return;
  }
  if (art?.layout === 'wash')
    yield* drawPicture(ctx, art, pictures.art, { x: 0, y: 0, width, height }, design);
  const quiet = press.with(
    art?.layout === 'wash' || pale
      ? legible(palette.accent, [palette.second, palette.paper])
      : design.gilt
        ? press.color
        : tone(palette.accent, levelOf(palette.accent) > 0.3 ? -0.14 : 0.16),
    design.gilt,
  );
  if (design.binding === 'cloth' || design.binding === 'leather') {
    const margin = width * 0.062;
    quiet.frame(
      { x: margin, y: margin, width: width - 2 * margin, height: height - 2 * margin },
      8,
    );
  }
  if ('ornament' in design.emblem) {
    quiet.stamp((c) =>
      drawMark(
        c as OffscreenCanvasRenderingContext2D,
        width / 2,
        height * 0.53,
        width * 0.12,
        c.fillStyle as string,
      ),
    );
  } else stampEmblem(quiet, design.emblem, width / 2, height / 2, width * 0.08, pictures.icon);
}
