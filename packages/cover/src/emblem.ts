import type { Emblem } from './design.ts';
import type { CoverImage } from './image.ts';
import { drawMark } from './pattern.ts';
import type { Context2D, Press } from './press.ts';

/** Resolution of a device cut from an emoji or picture. */
const DIE = 220;
const KEPT = 64;
const dies = new Map<string, OffscreenCanvas | null>();

/**
 * Stamps a book's device, centred on (x, y) within a circle of the given radius. An emoji or icon becomes a
 * silhouette with its darker parts and inner outlines cut away, as a brass die would be. Where there is no
 * such picture to be had, an ornament takes its place.
 */
export function stampEmblem(
  press: Press,
  emblem: Emblem,
  x: number,
  y: number,
  radius: number,
  icon?: CoverImage,
): void {
  const die =
    'emoji' in emblem
      ? cached(`emoji ${emblem.emoji}`, () => cutEmoji(emblem.emoji))
      : 'url' in emblem && icon
        ? cached(`icon ${icon.src}`, () => cutPicture(icon.bitmap))
        : null;
  if (!die) {
    stampOrnament(press, 'ornament' in emblem ? emblem.ornament : 0, x, y, radius * 0.92);
    return;
  }
  // The ink is applied to the die, because a canvas stamped straight on the cover would bring its own colour.
  const inked = new OffscreenCanvas(DIE, DIE);
  const ctx = inked.getContext('2d')!;
  ctx.drawImage(die, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = press.ink;
  ctx.fillRect(0, 0, DIE, DIE);
  press.stamp((target) => target.drawImage(inked, x - radius, y - radius, 2 * radius, 2 * radius));
}

function cached(key: string, cut: () => OffscreenCanvas | null): OffscreenCanvas | null {
  let die = dies.get(key);
  if (die === undefined) {
    die = cut();
    if (dies.size >= KEPT) dies.delete(dies.keys().next().value!);
    dies.set(key, die);
  }
  return die;
}

const coloured = new Map<string, OffscreenCanvas | null>();

/** An emoji as the system draws it, or null if it has none. */
export function colourEmoji(emoji: string): OffscreenCanvas | null {
  let canvas = coloured.get(emoji);
  if (canvas !== undefined) return canvas;
  const drawn = known(emoji);
  canvas = drawn && new OffscreenCanvas(DIE, DIE);
  if (drawn) canvas!.getContext('2d')!.putImageData(drawn, 0, 0);
  if (coloured.size >= KEPT) coloured.delete(coloured.keys().next().value!);
  coloured.set(emoji, canvas);
  return canvas;
}

function cutEmoji(emoji: string): OffscreenCanvas | null {
  const drawn = known(emoji);
  return drawn && cut(drawn);
}

function known(emoji: string): ImageData | null {
  const drawn = drawGlyph(emoji);
  if (!drawn) return null;
  // Without an emoji font every emoji is the same box; a private character shows what it looks like.
  const missing = drawGlyph('\u{10FFFD}');
  return missing && same(drawn, missing) ? null : drawn;
}

function drawGlyph(text: string): ImageData | null {
  const canvas = new OffscreenCanvas(DIE, DIE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const size = DIE * 0.76;
  ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  const m = ctx.measureText(text);
  // A sequence the font does not know falls apart into its members.
  if (m.width === 0 || m.width > size * 1.7) return null;
  const width = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const scale = Math.min(1.25, (DIE * 0.94) / Math.max(width, height, 1));
  ctx.translate(DIE / 2, DIE / 2);
  ctx.scale(scale, scale);
  ctx.fillText(text, m.actualBoundingBoxLeft - width / 2, m.actualBoundingBoxAscent - height / 2);
  return ctx.getImageData(0, 0, DIE, DIE);
}

function same(a: ImageData, b: ImageData): boolean {
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i + 3]! - b.data[i + 3]!) > 60) return false;
  }
  return true;
}

function cutPicture(image: ImageBitmap): OffscreenCanvas {
  const canvas = new OffscreenCanvas(DIE, DIE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const scale = (DIE * 0.92) / Math.max(image.width, image.height);
  const [width, height] = [image.width * scale, image.height * scale];
  ctx.beginPath();
  // The corners of a photograph are rounded off; those of an icon with a clear ground are empty anyway.
  ctx.roundRect((DIE - width) / 2, (DIE - height) / 2, width, height, DIE * 0.16);
  ctx.clip();
  ctx.drawImage(image, (DIE - width) / 2, (DIE - height) / 2, width, height);
  return cut(ctx.getImageData(0, 0, DIE, DIE));
}

/** Turns a coloured picture into one of ink and no ink. */
export function cutPixels({ data, width, height }: ImageData): Uint8ClampedArray {
  const count = width * height;
  const level = new Float32Array(count);
  const histogram = new Array<number>(32).fill(0);
  for (let i = 0; i < count; i++) {
    level[i] = (0.3 * data[i * 4]! + 0.59 * data[i * 4 + 1]! + 0.11 * data[i * 4 + 2]!) / 255;
    if (data[i * 4 + 3]! > 128) histogram[Math.min(31, Math.floor(level[i]! * 32))]!++;
  }
  const split = divide(histogram);
  const mask = new Uint8ClampedArray(count);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const alpha = data[i * 4 + 3]! / 255;
      if (alpha === 0) continue;
      // Light parts take the ink and dark ones do not; between parts of like tone, a line is left bare.
      const light = clamp((level[i]! - split) * 14 + 0.5);
      let step = 0;
      let border = 1;
      for (const [dx, dy] of [
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2],
      ] as const) {
        const [nx, ny] = [x + dx, y + dy];
        const j = ny * width + nx;
        const inside = nx >= 0 && ny >= 0 && nx < width && ny < height ? data[j * 4 + 3]! / 255 : 0;
        border = Math.min(border, inside);
        if (inside > 0.9) {
          for (let k = 0; k < 3; k++)
            step = Math.max(step, Math.abs(data[i * 4 + k]! - data[j * 4 + k]!) / 255);
        }
      }
      const line = clamp((step - 0.1) * 9);
      const outline = 1 - border;
      mask[i] = 255 * alpha * Math.max(outline, light * (1 - line));
    }
  }
  return mask;
}

function cut(pixels: ImageData): OffscreenCanvas {
  const mask = cutPixels(pixels);
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(pixels.width, pixels.height);
  for (let i = 0; i < mask.length; i++) image.data[i * 4 + 3] = mask[i]!;
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Otsu's threshold, kept low enough that most of a dark picture still takes ink. */
function divide(histogram: readonly number[]): number {
  const total = histogram.reduce((a, b) => a + b, 0);
  const sum = histogram.reduce((a, n, i) => a + n * i, 0);
  let [below, sumBelow, best, at] = [0, 0, 0, 0];
  histogram.forEach((n, i) => {
    below += n;
    sumBelow += n * i;
    const above = total - below;
    if (below === 0 || above === 0) return;
    const variance = below * above * (sumBelow / below - (sum - sumBelow) / above) ** 2;
    if (variance > best) [best, at] = [variance, i + 1];
  });
  let dark = histogram.slice(0, at).reduce((a, b) => a + b, 0);
  while (at > 0 && dark > total * 0.5) dark -= histogram[--at]!;
  return at / histogram.length;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Stock ornaments of a finisher's workshop. */
export function stampOrnament(
  press: Press,
  choice: number,
  x: number,
  y: number,
  radius: number,
): void {
  press.stamp((ctx) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(radius, radius);
    ORNAMENTS[choice % ORNAMENTS.length]!(ctx);
    ctx.restore();
  });
}

const TURN = Math.PI * 2;

function petals(
  ctx: Context2D,
  count: number,
  length: number,
  breadth: number,
  from = 0.1,
  turn = 0,
) {
  for (let i = 0; i < count; i++) {
    ctx.save();
    ctx.rotate((i / count) * TURN + turn);
    ctx.beginPath();
    ctx.moveTo(0, -from);
    ctx.bezierCurveTo(breadth, -length * 0.45, breadth * 0.7, -length * 0.85, 0, -length);
    ctx.bezierCurveTo(-breadth * 0.7, -length * 0.85, -breadth, -length * 0.45, 0, -from);
    ctx.fill();
    ctx.restore();
  }
}

function dot(ctx: Context2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TURN);
  ctx.fill();
}

function ring(ctx: Context2D, r: number, weight: number) {
  ctx.lineWidth = weight;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TURN);
  ctx.stroke();
}

const ORNAMENTS: readonly ((ctx: Context2D) => void)[] = [
  // An eight-petalled rose.
  (ctx) => {
    petals(ctx, 8, 0.92, 0.3, 0.2);
    dot(ctx, 0, 0, 0.12);
  },
  // A quatrefoil in a ring.
  (ctx) => {
    ring(ctx, 0.95, 0.05);
    petals(ctx, 4, 0.8, 0.38, 0.14);
    petals(ctx, 4, 0.72, 0.07, 0.3, TURN / 8);
  },
  // A compass star.
  (ctx) => {
    for (const [count, length, turn] of [
      [4, 1, 0],
      [4, 0.62, TURN / 8],
    ] as const) {
      for (let i = 0; i < count; i++) {
        ctx.save();
        ctx.rotate((i / count) * TURN + turn);
        ctx.beginPath();
        ctx.moveTo(0, -length);
        ctx.lineTo(0.15, -0.15);
        ctx.lineTo(0, 0);
        ctx.fill();
        ctx.lineWidth = 0.025;
        ctx.beginPath();
        ctx.moveTo(0, -length);
        ctx.lineTo(-0.15, -0.15);
        ctx.lineTo(0, 0);
        ctx.stroke();
        ctx.restore();
      }
    }
  },
  // A sun.
  (ctx) => {
    dot(ctx, 0, 0, 0.36);
    for (let i = 0; i < 16; i++) {
      ctx.save();
      ctx.rotate((i / 16) * TURN);
      const tip = i % 2 ? 0.76 : 1;
      ctx.beginPath();
      ctx.moveTo(-0.055, -0.45);
      ctx.lineTo(0, -tip);
      ctx.lineTo(0.055, -0.45);
      ctx.fill();
      ctx.restore();
    }
  },
  // A sprig.
  (ctx) => {
    ctx.lineWidth = 0.045;
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.quadraticCurveTo(0.08, 0.2, 0, -0.45);
    ctx.stroke();
    const leaf = (x: number, y: number, angle: number, length: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      petals(ctx, 1, length, length * 0.3, 0);
      ctx.restore();
    };
    leaf(0, -0.4, 0, 0.6);
    for (const [y, length] of [
      [-0.12, 0.62],
      [0.24, 0.68],
      [0.6, 0.55],
    ] as const) {
      for (const side of [-1, 1]) leaf(0.04, y + 0.06, side * 0.95, length);
    }
  },
  // The open book.
  (ctx) => {
    ctx.save();
    ctx.scale(0.01, 0.01);
    drawMark(ctx as OffscreenCanvasRenderingContext2D, 0, 78, 190, ctx.fillStyle as string);
    ctx.restore();
  },
  // A crescent and stars.
  (ctx) => {
    ctx.beginPath();
    // The angles at which circles of these radii, 0.3 apart, cross.
    ctx.arc(-0.05, 0, 0.82, 0.844, TURN - 0.844);
    ctx.arc(0.25, 0, 0.66, TURN - 1.191, 1.191, true);
    ctx.fill();
    for (const [x, y, r] of [
      [0.42, -0.1, 0.26],
      [0.78, 0.34, 0.15],
      [0.72, -0.52, 0.13],
    ] as const) {
      ctx.save();
      ctx.translate(x, y);
      petals(ctx, 4, r, r * 0.3, 0);
      ctx.restore();
    }
  },
  // An interlaced knot.
  (ctx) => {
    ctx.lineWidth = 0.085;
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate((i * TURN) / 4 + TURN / 8);
      ctx.beginPath();
      ctx.ellipse(0, -0.42, 0.3, 0.5, 0, 0, TURN);
      ctx.stroke();
      ctx.restore();
    }
    dot(ctx, 0, 0, 0.07);
  },
];
