import type { CoverDesign } from './design.ts';
import { QUARTER } from './fronts.ts';
import type { PanelName } from './paint.ts';
import type { Context2D } from './press.ts';
import { randomFrom } from './random.ts';

/** Threads to a centimetre of bookcloth. */
const THREADS = 24;
/** Of the tile, to a thread. */
const PIXELS = 8;
const TILE = 24 * PIXELS;
const tiles = new Map<string, OffscreenCanvas>();

/** Lays the texture of cloth or paper over a finished panel. Shelf-size copies can do without. */
export function weave(
  ctx: Context2D,
  name: PanelName,
  design: CoverDesign,
  pixelsPerCm: number,
): void {
  const { width, height } = ctx.canvas;
  const { binding } = design;
  lay(ctx, tile(binding === 'cloth' ? 'cloth' : 'paper'), 0, 0, width, height, pixelsPerCm);
  if (binding !== 'quarter') return;
  const strip = name === 'spine' ? width : width * QUARTER;
  lay(ctx, tile('cloth'), name === 'back' ? width - strip : 0, 0, strip, height, pixelsPerCm);
}

function lay(
  ctx: Context2D,
  texture: OffscreenCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  scale: number,
) {
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = 0.38;
  ctx.fillStyle = ctx.createPattern(texture, 'repeat')!;
  ctx.translate(x, y);
  const size = scale / (THREADS * PIXELS);
  ctx.scale(size, size);
  ctx.fillRect(0, 0, width / size, height / size);
  ctx.restore();
}

function tile(kind: 'cloth' | 'paper'): OffscreenCanvas {
  let canvas = tiles.get(kind);
  if (canvas) return canvas;
  canvas = new OffscreenCanvas(TILE, TILE);
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(TILE, TILE);
  const random = randomFrom(kind === 'cloth' ? 11 : 23);
  const warp = Array.from({ length: TILE }, random);
  const weft = Array.from({ length: TILE }, random);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      let level: number;
      if (kind === 'cloth') {
        // Over and under by turns, with threads of uneven thickness.
        const [i, j] = [Math.floor(x / PIXELS), Math.floor(y / PIXELS)];
        const over = (i + j) % 2 === 0;
        const round = Math.sin(((over ? x % PIXELS : y % PIXELS) / PIXELS) * Math.PI);
        level = 60 + 110 * round + 46 * (over ? warp[i]! : weft[j]!) + 14 * random();
      } else level = 104 + 48 * random();
      const at = (y * TILE + x) * 4;
      image.data[at] = image.data[at + 1] = image.data[at + 2] = level;
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  tiles.set(kind, canvas);
  return canvas;
}
