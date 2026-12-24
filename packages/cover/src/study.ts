import { lchToRgb, rgbToLch, toHex, type Lch } from './color.ts';
import { accentOf, average } from './palette.ts';

/** What a cover needs to know about a picture, found on a small copy of it. Plain data. */
export interface ImageStudy {
  /** Of the picture itself, in pixels. */
  width: number;
  height: number;
  /** Its main colours, the commonest first. */
  swatches: Swatch[];
  /** The hue that sets the picture apart, which need not be common. */
  accent: Lch;
  /** Four colours from left to right, enough to suggest the picture where it is only a few pixels wide. */
  strip: string[];
  /** A gradient or plain colour, with nothing in it to crop to and no detail to lose. */
  flat: boolean;
  /** Where the eye goes: weights from 0 to 1, row by row. */
  interest: { columns: number; rows: number; values: number[] };
}

export interface Swatch extends Lch {
  /** Part of the picture it covers, 0..1. */
  share: number;
}

/** A part of a picture, in fractions of its width and height. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Width of the copy to study. */
export const STUDY_WIDTH = 72;
const COLUMNS = 24;
const CLUSTERS = 6;

/**
 * @param pixels RGBA bytes of a copy of the picture, `columns` wide; `STUDY_WIDTH` is enough
 * @param size of the picture itself
 */
export function studyPixels(
  pixels: Uint8ClampedArray,
  columns: number,
  size: { width: number; height: number },
): ImageStudy {
  const rows = Math.floor(pixels.length / 4 / columns);
  const count = columns * rows;
  const colors: Lch[] = new Array(count);
  // OKLab coordinates, in which distances are about as large as they look.
  const lab = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const alpha = pixels[i * 4 + 3]! / 255;
    // Transparent parts are printed on pale paper.
    const on = (channel: number) => pixels[i * 4 + channel]! * alpha + 240 * (1 - alpha);
    const color = rgbToLch([on(0), on(1), on(2)]);
    colors[i] = color;
    lab.set([color.l, color.c * Math.cos(color.h), color.c * Math.sin(color.h)], i * 3);
  }
  const { interest, flat } = interestIn(lab, columns, rows);
  return {
    ...size,
    swatches: cluster(lab),
    accent: accentOf(colors),
    strip: [0, 1, 2, 3].map((quarter) =>
      toHex(
        lchToRgb(
          average(colors.filter((_, i) => Math.floor(((i % columns) / columns) * 4) === quarter)),
        ),
      ),
    ),
    flat,
    interest,
  };
}

/** K-means, started from the colours that differ most, so that the result does not depend on chance. */
function cluster(lab: Float32Array): Swatch[] {
  const count = lab.length / 3;
  const distance = (i: number, c: readonly number[]) =>
    (lab[i * 3]! - c[0]!) ** 2 + (lab[i * 3 + 1]! - c[1]!) ** 2 + (lab[i * 3 + 2]! - c[2]!) ** 2;
  const mean = [0, 0, 0];
  for (let i = 0; i < lab.length; i++) mean[i % 3]! += lab[i]! / count;
  let centers: number[][] = [mean];
  const nearest = new Float32Array(count).fill(Infinity);
  while (centers.length < CLUSTERS) {
    let farthest = 0;
    let reach = 0;
    for (let i = 0; i < count; i++) {
      nearest[i] = Math.min(nearest[i]!, distance(i, centers.at(-1)!));
      if (nearest[i]! > reach) [farthest, reach] = [i, nearest[i]!];
    }
    if (reach < 0.0004) break;
    centers.push(Array.from(lab.subarray(farthest * 3, farthest * 3 + 3)));
  }
  let sums: number[][] = [];
  for (let round = 0; round < 6; round++) {
    sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < count; i++) {
      let best = 0;
      let least = Infinity;
      centers.forEach((center, k) => {
        const d = distance(i, center);
        if (d < least) [best, least] = [k, d];
      });
      const sum = sums[best]!;
      for (let k = 0; k < 3; k++) sum[k]! += lab[i * 3 + k]!;
      sum[3]!++;
    }
    sums = sums.filter((sum) => sum[3]! > 0);
    centers = sums.map(([l, a, b, n]) => [l! / n!, a! / n!, b! / n!]);
  }
  return centers
    .map(([l, a, b], k) => ({
      l: l!,
      c: Math.hypot(a!, b!),
      h: Math.atan2(b!, a!),
      share: sums[k]![3]! / count,
    }))
    .sort((a, b) => b.share - a.share);
}

/** Detail, and colours unlike the rest of the picture, are what the eye goes to. */
function interestIn(lab: Float32Array, columns: number, rows: number) {
  const count = columns * rows;
  const mean = [0, 0, 0];
  for (let i = 0; i < lab.length; i++) mean[i % 3]! += lab[i]! / count;
  const across = Math.min(COLUMNS, columns);
  const down = Math.max(1, Math.min(rows, Math.round((across * rows) / columns)));
  const values = new Array<number>(across * down).fill(0);
  const steps: number[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const i = y * columns + x;
      const step = (j: number) =>
        Math.hypot(
          lab[i * 3]! - lab[j * 3]!,
          lab[i * 3 + 1]! - lab[j * 3 + 1]!,
          lab[i * 3 + 2]! - lab[j * 3 + 2]!,
        );
      const edge = Math.max(
        x + 1 < columns ? step(i + 1) : 0,
        y + 1 < rows ? step(i + columns) : 0,
      );
      steps.push(edge);
      const unlike = Math.hypot(
        (lab[i * 3]! - mean[0]!) * 0.6,
        lab[i * 3 + 1]! - mean[1]!,
        lab[i * 3 + 2]! - mean[2]!,
      );
      const cell = Math.floor((y / rows) * down) * across + Math.floor((x / columns) * across);
      values[cell]! += edge + 0.8 * unlike;
    }
  }
  steps.sort((a, b) => a - b);
  const flat = steps[Math.floor(steps.length * 0.985)]! < 0.045;
  const top = Math.max(...values);
  return {
    flat,
    interest: {
      columns: across,
      rows: down,
      values: values.map((v) => (top > 0 ? Math.round((v / top) * 100) / 100 : 0)),
    },
  };
}

/**
 * The part of a picture to show in a frame of the given shape (width / height): as large as possible, and
 * placed so that what is of interest is near its middle. `zoom` above 1 shows a smaller part.
 */
export function cropTo(study: ImageStudy, aspect: number, zoom = 1): Crop {
  const own = study.width / study.height;
  const width = Math.min(1, aspect / own) / zoom;
  const height = Math.min(1, own / aspect) / zoom;
  const { columns, rows, values } = study.interest;
  const alongX = Array.from({ length: columns }, (_, x) => {
    let sum = 0;
    for (let y = 0; y < rows; y++) sum += values[y * columns + x]!;
    return sum;
  });
  const alongY = Array.from({ length: rows }, (_, y) =>
    values.slice(y * columns, (y + 1) * columns).reduce((sum, v) => sum + v, 0),
  );
  // Without a reason to do otherwise, pictures are hung a little above their middle.
  return { x: slide(alongX, width, 0.5), y: slide(alongY, height, 0.42), width, height };
}

/** Where a window of the given size catches most, counting what lies near its middle for more. */
function slide(values: readonly number[], size: number, rest: number): number {
  const room = 1 - size;
  if (room < 0.004) return Math.max(0, room / 2);
  const floor = Math.min(...values);
  const total = values.reduce((sum, v) => sum + v - floor, 0);
  let best = room * rest;
  let most = -Infinity;
  const STEPS = 48;
  for (let step = 0; step <= STEPS; step++) {
    const at = (room * step) / STEPS;
    let score = 0;
    values.forEach((v, i) => {
      const offset = Math.abs((i + 0.5) / values.length - at - size / 2) / (size / 2);
      if (offset < 1) score += (v - floor) * (1 - 0.7 * offset * offset);
    });
    score = total > 0 ? score / total : 0;
    score -= 0.12 * Math.abs(at / room - rest);
    if (score > most + 1e-9) [best, most] = [at, score];
  }
  return best;
}

/** Trims a crop to another shape about its middle, for a panel that is not quite the one it was made for. */
export function refit(crop: Crop, image: { width: number; height: number }, aspect: number): Crop {
  const own = (crop.width * image.width) / (crop.height * image.height);
  const width = crop.width * Math.min(1, aspect / own);
  const height = crop.height * Math.min(1, own / aspect);
  return {
    x: crop.x + (crop.width - width) / 2,
    y: crop.y + (crop.height - height) / 2,
    width,
    height,
  };
}
