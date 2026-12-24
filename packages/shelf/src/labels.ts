import {
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type WebGLRenderer,
} from 'three';
import { LABEL } from './joinery.ts';
import { type Context2D, type Rect, Sheet } from './sheet.ts';

export interface LabelKind {
  /** Size of a card, cm. */
  width: number;
  height: number;
  /** Pixels per centimetre. */
  resolution: number;
  material: MeshStandardMaterial;
  draw(ctx: Context2D, area: Rect, text: string): void;
}

function letter(ctx: Context2D, text: string, size: number, room: number, spacing: number): number {
  const set = (size: number) => {
    ctx.font = `${size}px "Jacket Text", Georgia, serif`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${size * spacing}px`;
    return ctx.measureText(text).width;
  };
  const fitted = Math.min(size, (size * room) / set(size));
  set(fitted);
  return fitted;
}

const CASE_FONT = (size: number) => `${size}px "Jacket Text", Georgia, serif`;
/** Between two lines of capitals, em. */
const LEADING = 0.9;
/** Sizes in card heights: the largest for one line and for two, and the smallest that can be read across a room. */
const ONE_LINE = 0.86;
const TWO_LINES = 0.55;
const LEGIBLE = 0.38;

/**
 * Sets a label in one line or two, whichever lets it be larger, and shortens it if it would still be small.
 * `fitting` tells at what size words fill the width of the card.
 */
export function inscription(
  text: string,
  fitting: (words: string) => number,
): { lines: string[]; size: number } {
  const sizeOf = (lines: string[]) =>
    Math.min(lines.length > 1 ? TWO_LINES : ONE_LINE, ...lines.map(fitting));
  let lines = [text];
  for (const { index } of text.matchAll(/\s+/g)) {
    const rest = text.slice(index).trim();
    if (/^[·–]/.test(rest)) continue;
    // A dot between names is not needed where the line ends; a dash is.
    const pair = [text.slice(0, index).replace(/\s*·$/, ''), rest];
    const gain = lines.length > 1 ? 1 : 1.05;
    if (sizeOf(pair) > sizeOf(lines) * gain) lines = pair;
  }
  lines = lines.map((line) => {
    if (fitting(line) >= LEGIBLE) return line;
    let end = line.length - 1;
    while (end > 1 && fitting(`${line.slice(0, end).trimEnd()}…`) < LEGIBLE) end--;
    return `${line.slice(0, end).trimEnd()}…`;
  });
  return { lines, size: sizeOf(lines) };
}

/** Written cards, for the brass holders on the bookcases. */
export const caseLabels = (): LabelKind => ({
  ...LABEL.card,
  resolution: 26,
  material: new MeshStandardMaterial({ roughness: 0.9 }),
  draw(ctx, { width, height }, text) {
    ctx.fillStyle = '#cfc0a0';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#1d1510';
    ctx.textAlign = 'center';
    const { lines, size } = inscription(text.toLocaleUpperCase(), (words) => {
      ctx.font = CASE_FONT(100);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
      return (100 * width * 0.92) / ctx.measureText(words).width / height;
    });
    const pixels = size * height;
    ctx.font = CASE_FONT(pixels);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${pixels * 0.06}px`;
    lines.forEach((words, i) => {
      const middle = height / 2 + (i - (lines.length - 1) / 2) * LEADING * pixels;
      // Capitals are 0.66 em high, and letter spacing also follows the last letter.
      ctx.fillText(words, width / 2 + pixels * 0.03, middle + pixels * 0.33);
    });
  },
});

/** Names of groups, in gold leaf on the edges of the shelves. */
export function shelfLabels(): LabelKind {
  const material = new MeshStandardMaterial({
    color: new Color(0.72, 0.52, 0.27),
    metalness: 0.7,
    roughness: 0.5,
    transparent: true,
    depthWrite: false,
  });
  return {
    width: 24,
    height: 2,
    resolution: 24,
    material,
    draw(ctx, { width, height }, text) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      letter(ctx, text, height * 0.78, width, 0.03);
      ctx.fillText(text, 0, height * 0.74);
    },
  };
}

/** Many small pieces of lettering in one draw call. */
export class Labels {
  private sheet: Sheet | null = null;
  private pending: { cell: number; text: string }[] = [];

  constructor(private readonly kind: LabelKind) {
    const { material } = kind;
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
      if (!material.transparent) return;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          diffuseColor.a *= texture2D(map, vMapUv).r;
        #endif`,
      );
    };
    material.customProgramCacheKey = () => `turner-shelf-label-${material.transparent}`;
  }

  get material(): MeshStandardMaterial {
    return this.kind.material;
  }

  build(texts: string[]): InstancedMesh {
    const { width, height, resolution, material } = this.kind;
    this.sheet?.dispose();
    const sheet = new Sheet(
      Math.round(width * resolution),
      Math.round(height * resolution),
      texts.length,
    );
    this.sheet = sheet;
    material.map = sheet.texture;
    material.needsUpdate = true;
    const cells = new Float32Array(texts.length * 4);
    texts.forEach((_, i) => sheet.rect(i % sheet.capacity, cells, i * 4));
    this.pending = texts.slice(0, sheet.capacity).map((text, cell) => ({ cell, text }));
    const geometry = new PlaneGeometry(width, height).translate(0, 0, 0.12);
    geometry.setAttribute('cell', new InstancedBufferAttribute(cells, 4));
    return new InstancedMesh(geometry, material, texts.length);
  }

  paint(renderer: WebGLRenderer): boolean {
    if (!this.pending.length || !this.sheet) return false;
    for (const { cell, text } of this.pending) {
      this.sheet.paint(renderer, cell, (ctx, area) => this.kind.draw(ctx, area, text));
    }
    this.sheet.flush(renderer);
    this.pending = [];
    return true;
  }

  dispose(): void {
    this.sheet?.dispose();
    this.material.dispose();
  }
}
