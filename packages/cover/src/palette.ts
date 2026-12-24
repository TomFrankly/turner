import { contrast, lchToRgb, luminance, rgbToLch, toHex, type Lch } from './color.ts';
import type { JacketPalette } from './spec.ts';

/** Large type is legible from 3:1; this leaves a margin for lighting in a rendered scene. */
const MIN_ACCENT_CONTRAST = 4.5;
const HUE_BINS = 24;

/**
 * Builds a palette from a painting's own colours: the accent is its most telling saturated hue,
 * and the neutrals are tinted towards its lights and darks.
 *
 * @param pixels RGBA bytes; a 64 px wide copy of the painting is plenty.
 */
export function paletteFromPixels(pixels: Uint8ClampedArray): JacketPalette {
  const colors: Lch[] = [];
  for (let i = 0; i < pixels.length; i += 4) {
    colors.push(rgbToLch([pixels[i]!, pixels[i + 1]!, pixels[i + 2]!]));
  }
  colors.sort((a, b) => a.l - b.l);
  const decile = Math.max(1, Math.floor(colors.length / 10));
  return paletteFromTones(
    average(colors.slice(-decile)),
    average(colors.slice(0, decile)),
    accentOf(colors),
  );
}

/** A palette for a book without a painting, always the same for the same title. */
export function paletteFromTitle(title: string): JacketPalette {
  // Traditional bookcloth hues: brick, ochre, moss, bottle green, petrol, Prussian blue, violet, plum.
  const hues = [32, 62, 118, 160, 205, 255, 300, 350];
  const hue = (hues[(hash(title) >>> 16) % hues.length]! * Math.PI) / 180;
  return paletteFromTones(
    { l: 0.9, c: 0.014, h: 1.5 },
    { l: 0.25, c: 0.02, h: hue },
    { l: 0.45, c: 0.12, h: hue },
  );
}

function paletteFromTones(light: Lch, dark: Lch, accent: Lch): JacketPalette {
  const ground: Lch = { l: 0.89, c: Math.min(light.c, 0.014), h: light.h };
  return {
    ground: toHex(lchToRgb(ground)),
    accent: toHex(lchToRgb(darkenUntilLegible(accent, ground))),
    ink: toHex(lchToRgb({ l: 0.25, c: Math.min(dark.c, 0.02), h: dark.h })),
    paper: toHex(lchToRgb({ l: 0.94, c: 0.016, h: 1.5 })),
    endpaper: toHex(lchToRgb({ l: 0.8, c: Math.min(light.c, 0.03), h: light.h })),
  };
}

/**
 * The hue that stands out most from the painting's overall cast. Chroma counts for little where it
 * lies along the hue of the average colour, which keeps old varnish from making every accent brown;
 * the fourth power lets a small vivid passage beat a large dull one.
 */
export function accentOf(colors: Lch[]): Lch {
  const cast = average(colors);
  const bins = Array.from({ length: HUE_BINS }, () => ({ weight: 0, x: 0, y: 0, l: 0 }));
  for (const { l, c, h } of colors) {
    if (l < 0.25 || l > 0.85) continue;
    const bin = bins[Math.floor(((h / (2 * Math.PI) + 1) % 1) * HUE_BINS)]!;
    const weight = (c * (Math.abs(Math.sin(h - cast.h)) + 0.15)) ** 4;
    bin.weight += weight;
    bin.x += weight * c * Math.cos(h);
    bin.y += weight * c * Math.sin(h);
    bin.l += weight * l;
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (best.weight === 0) return { l: 0.4, c: 0, h: 0 };
  const x = best.x / best.weight;
  const y = best.y / best.weight;
  return {
    l: best.l / best.weight,
    c: clamp(Math.hypot(x, y) * 1.25, 0, 0.17),
    h: Math.atan2(y, x),
  };
}

function darkenUntilLegible(color: Lch, ground: Lch): Lch {
  const base = luminance(lchToRgb(ground));
  const result = { ...color };
  while (result.l > 0.1 && contrast(luminance(lchToRgb(result)), base) < MIN_ACCENT_CONTRAST) {
    result.l -= 0.01;
  }
  return result;
}

export function average(colors: Lch[]): Lch {
  let l = 0;
  let a = 0;
  let b = 0;
  for (const color of colors) {
    l += color.l / colors.length;
    a += (color.c * Math.cos(color.h)) / colors.length;
    b += (color.c * Math.sin(color.h)) / colors.length;
  }
  return { l, c: Math.hypot(a, b), h: Math.atan2(b, a) };
}

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** FNV-1a. */
export function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
