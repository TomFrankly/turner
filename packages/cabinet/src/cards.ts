import type { CoverImage } from '@turner/cover';
import type { DrawerPlan } from '@turner/library';
import { type Context2D, type Rect, Sheet } from '@turner/shelf/parts';
import {
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  PlaneGeometry,
} from 'three';
import { FOLDER } from './layout.ts';

/** Paper with something painted on each instance. */
export function paperMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.88 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 cell;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        #ifdef USE_MAP
          vMapUv = cell.xy + vec2(uv.x, 1.0 - uv.y) * cell.zw;
        #endif`,
      );
  };
  material.customProgramCacheKey = () => 'turner-cabinet-paper';
  return material;
}

const WHITE = new Color('#fff');

/** As many pieces of paper as the sheet has cells, `cells` telling which is whose. */
export function papers(
  size: { width: number; height: number },
  sheet: Sheet,
  material: MeshStandardMaterial,
  count: number,
  first = 0,
): InstancedMesh {
  const geometry = new PlaneGeometry(size.width, size.height);
  const cells = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) sheet.rect(first + i, cells, i * 4);
  geometry.setAttribute('cell', new InstancedBufferAttribute(cells, 4));
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.receiveShadow = true;
  // Some of it is tinted. All of it has a colour, so that it shares one program on the GPU.
  for (let i = 0; i < count; i++) mesh.setColorAt(i, WHITE);
  return mesh;
}

const serif = (size: number) => `${size}px "Jacket Text", Georgia, serif`;
const sans = (size: number) => `600 ${size}px "Jacket Sans", "Helvetica Neue", Arial, sans-serif`;
const EMOJI = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

/** Breaks a text into lines of about the same length, whichever number lets it be set largest. */
export function setTitle(
  text: string,
  box: { width: number; height: number },
  measure: (text: string) => number,
  options: {
    /** All of it, however small, with every space where it was put. */
    whole?: boolean;
  } = {},
): { lines: string[]; size: number } {
  const all = options.whole ? text : text.trim().replace(/\s+/g, ' ');
  const LEADING = 1.06;
  const sizeOf = (lines: string[]) =>
    Math.min(
      (box.height / lines.length / LEADING) * (lines.length === 1 ? 0.8 : 1),
      ...lines.map((line) => box.width / Math.max(1e-6, measure(line))),
    );
  let best = { lines: [all], size: sizeOf([all]) };
  for (const { index } of all.trimEnd().matchAll(/\s/g)) {
    const lines = [all.slice(0, index), all.slice(index + 1)];
    const size = sizeOf(lines);
    if (size > best.size * 1.08) best = { lines, size };
  }
  // Smaller than this nobody could read it: better a part of it.
  const least = box.height * 0.27;
  if (best.size >= least || options.whole) return best;
  const lines = best.lines.map((line) => {
    if (measure(line) * least <= box.width) return line;
    let end = line.length - 1;
    while (end > 1 && measure(`${line.slice(0, end).trimEnd()}…`) * least > box.width) end--;
    return `${line.slice(0, end).trimEnd()}…`;
  });
  return { lines, size: least };
}

/** Where the letters of a card are, in pixels from its upper left corner. */
export interface CardLayout {
  /** The place between letters that is nearest to a point. */
  offsetAt(x: number, y: number): number;
}

/** Where the icon of a card is, in hundredths of the card's height. @param striped whether it has a colour */
export const iconOn = (striped: boolean) => ({ left: striped ? 20 : 14, top: 21, size: 58 });

/** Faint, so that it is not taken for the icon itself. */
function paintNoIcon(ctx: Context2D, x: number, y: number, radius: number): void {
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = ctx.fillStyle = '#7d6a55';
  ctx.lineWidth = radius * 0.09;
  ctx.lineCap = 'round';
  ctx.setLineDash([radius * 0.2, radius * 0.22]);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.52, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(x + side * radius * 0.34, y - radius * 0.24, radius * 0.09, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * The card on a drawer: the tag's icon and title, a stripe in its colour, and how many notes there are.
 *
 * @param writing if the title is being written: offsets in it, whether the caret is to be seen, and whether a card
 * without an icon has a place for one
 */
export function paintCard(
  ctx: Context2D,
  { width, height }: Rect,
  drawer: Pick<DrawerPlan, 'title' | 'icon' | 'color'> & { count?: number },
  picture?: CoverImage,
  writing?: { selection: readonly [number, number]; caret: boolean; hasPlace?: boolean },
): CardLayout {
  ctx.fillStyle = '#e9dfc6';
  ctx.fillRect(0, 0, width, height);
  const unit = height / 100;
  if (drawer.color) {
    ctx.fillStyle = drawer.color;
    ctx.fillRect(0, 0, 9 * unit, height);
  }
  const { icon } = drawer;
  const place = iconOn(drawer.color !== undefined);
  let left = place.left * unit;
  const across = place.size * unit;
  if (icon && 'emoji' in icon) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#2b211a';
    ctx.font = `${across * 0.86}px ${EMOJI}`;
    ctx.fillText(icon.emoji, left + across / 2, height * 0.53);
    left += across + 9 * unit;
  } else if (picture) {
    const { bitmap } = picture;
    const scale = across / Math.max(bitmap.width, bitmap.height);
    const [w, h] = [bitmap.width * scale, bitmap.height * scale];
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, left + (across - w) / 2, (height - h) / 2, w, h);
    left += across + 9 * unit;
  } else if (writing?.hasPlace) {
    paintNoIcon(ctx, left + across / 2, height / 2, across * 0.4);
    left += across + 9 * unit;
  }
  const count = drawer.count === undefined ? '' : String(drawer.count);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#7d6a55';
  ctx.font = serif(25 * unit);
  ctx.fillText(count, width - 9 * unit, height - 11 * unit);
  const right = width - 14 * unit - ctx.measureText(count).width;

  ctx.textAlign = 'left';
  ctx.font = serif(100);
  const { lines, size } = setTitle(
    writing ? drawer.title : drawer.title || 'Untitled',
    { width: right - left, height: 84 * unit },
    (text) => ctx.measureText(text).width / 100,
    { whole: writing !== undefined },
  );
  ctx.font = serif(size);
  // Lines are parted by one character each.
  let start = 0;
  const placed = lines.map((line, i) => {
    const from = start;
    start += line.length + 1;
    const middle = height / 2 + (i - (lines.length - 1) / 2) * 1.06 * size;
    return { line, from, middle };
  });
  if (writing) paintSelection(ctx, placed, left, size, writing);
  ctx.fillStyle = '#231b15';
  for (const { line, middle } of placed) ctx.fillText(line, left, middle + size * 0.31);
  return {
    offsetAt(x, y) {
      const near = placed.reduce((a, b) =>
        Math.abs(b.middle - y) < Math.abs(a.middle - y) ? b : a,
      );
      ctx.save();
      ctx.font = serif(size);
      const stops = stopsOf(near.line);
      const widths = stops.map((stop) => ctx.measureText(near.line.slice(0, stop)).width);
      ctx.restore();
      let best = 0;
      widths.forEach((w, i) => {
        if (Math.abs(left + w - x) < Math.abs(left + widths[best]! - x)) best = i;
      });
      return near.from + stops[best]!;
    },
  };
}

/** Places in a text where a caret can stand: not within what is seen as one character. */
function stopsOf(text: string): number[] {
  const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text);
  return [...Array.from(letters, ({ index }) => index), text.length];
}

function paintSelection(
  ctx: Context2D,
  lines: readonly { line: string; from: number; middle: number }[],
  left: number,
  size: number,
  { selection, caret }: { selection: readonly [number, number]; caret: boolean },
): void {
  const [from, to] = [Math.min(...selection), Math.max(...selection)];
  for (const { line, from: first, middle } of lines) {
    const last = first + line.length;
    if (to < first || from > last) continue;
    const xOf = (offset: number) => {
      const within = Math.min(line.length, Math.max(0, offset - first));
      return left + ctx.measureText(line.slice(0, within)).width;
    };
    const top = middle - size * 0.5;
    if (from !== to) {
      ctx.fillStyle = 'rgb(70 110 170 / 0.32)';
      ctx.fillRect(xOf(from), top, xOf(to) - xOf(from), size);
    } else if (caret) {
      ctx.fillStyle = '#231b15';
      ctx.fillRect(xOf(from) - size * 0.02, top, Math.max(2, size * 0.045), size);
    }
  }
}

/** What is stuck on the tab of a folder, cm. */
export const STICKER = { width: FOLDER.tabWidth - 0.9, height: FOLDER.tab - 0.5 } as const;

export function paintTab(ctx: Context2D, { width, height }: Rect, label: string, color: string) {
  ctx.fillStyle = '#f6f1e3';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height * 0.1);
  ctx.fillRect(0, height * 0.9, width, height * 0.1);
  ctx.fillStyle = '#221c18';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = sans(100);
  const size = Math.min(height * 0.86, (width * 0.92 * 100) / ctx.measureText(label).width);
  ctx.font = sans(size);
  ctx.fillText(label, width / 2, height / 2 + size * 0.355);
}
