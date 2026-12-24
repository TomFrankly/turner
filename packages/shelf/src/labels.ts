import {
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type WebGLRenderer,
} from 'three';
import { LABEL } from './joinery.ts';
import { Sheet } from './sheet.ts';

/** Written cards in the brass holders on the bookcases. */
export class Labels {
  readonly material = new MeshStandardMaterial({ roughness: 0.9 });
  private sheet: Sheet | null = null;
  private pending: { cell: number; text: string }[] = [];

  constructor() {
    this.material.onBeforeCompile = (shader) => {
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
  }

  build(texts: string[]): InstancedMesh {
    this.sheet?.dispose();
    const sheet = new Sheet(396, 108, texts.length);
    this.sheet = sheet;
    this.material.map = sheet.texture;
    this.material.needsUpdate = true;
    const cells = new Float32Array(texts.length * 4);
    texts.forEach((_, i) => sheet.rect(i % sheet.capacity, cells, i * 4));
    this.pending = texts.slice(0, sheet.capacity).map((text, cell) => ({ cell, text }));
    const { width, height } = LABEL.card;
    const geometry = new PlaneGeometry(width, height).translate(0, 0, 0.12);
    geometry.setAttribute('cell', new InstancedBufferAttribute(cells, 4));
    return new InstancedMesh(geometry, this.material, texts.length);
  }

  paint(renderer: WebGLRenderer): boolean {
    if (!this.pending.length || !this.sheet) return false;
    for (const { cell, text } of this.pending) {
      this.sheet.paint(renderer, cell, (ctx, { width, height }) => {
        ctx.fillStyle = '#cfc0a0';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = '#1d1510';
        ctx.textAlign = 'center';
        const words = text.toLocaleUpperCase();
        const set = (size: number) => {
          ctx.font = `${size}px "Jacket Text", Georgia, serif`;
          if ('letterSpacing' in ctx) ctx.letterSpacing = `${size * 0.09}px`;
          return ctx.measureText(words).width;
        };
        const size = Math.min(46, (46 * (width - 36)) / set(46));
        set(size);
        ctx.fillText(words, width / 2 + size * 0.045, height / 2 + size * 0.33);
      });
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
