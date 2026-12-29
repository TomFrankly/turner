import * as hb from 'harfbuzzjs';
import type { FontRef } from '@turner/core';

/** Reads a font file by its name within the font directory. */
export interface FontLoader {
  (file: string): Promise<ArrayBuffer>;
}

/** `FontRef` plus the position on the weight axis that the glyphs were measured at. */
export interface TypesetFontRef extends FontRef {
  weight?: number;
  /** See `FaceSpec`. `unitsPerEm` has it in it already. */
  scale?: number;
}

/** Shaped text in font units. Arrays are parallel. */
export interface Shaped {
  glyphs: number[];
  advances: number[];
  dxs: number[];
  dys: number[];
  /** Index into the text of the first character of each glyph's cluster. */
  clusters: number[];
  /** Sum of the advances. */
  width: number;
}

export interface GlyphBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

interface FaceSource {
  key: string;
  file: string;
  weight?: number;
  scale?: number;
  alternates?: Readonly<Record<number, number>>;
}

/** Joiners, variation selectors and the like, which shaping deals with whether or not it has a glyph. */
const INVISIBLE = /^[\p{Default_Ignorable_Code_Point}\s]$/u;

const faces = new WeakMap<ArrayBuffer, hb.Face>();

/** A face at one weight: shapes text and yields outlines, both in font units. */
export class Face {
  readonly unitsPerEm: number;
  readonly ref: TypesetFontRef;
  readonly #font: hb.Font;
  readonly #buffer = new hb.Buffer();
  readonly #features = new Map<string, hb.Feature[]>();
  readonly #shaped = new Map<string, Map<string, Shaped>>();
  readonly #language: string;
  readonly #known = new Map<string, boolean>();
  readonly #bounds = new Map<number, GlyphBounds>();
  readonly #tags: ReadonlySet<string>;
  readonly #alternates: Readonly<Record<number, number>>;

  constructor(spec: FaceSource, data: ArrayBuffer, language = 'en') {
    const { key, file, weight, scale = 1 } = spec;
    let face = faces.get(data);
    if (!face) faces.set(data, (face = new hb.Face(new hb.Blob(data))));
    this.#font = new hb.Font(face);
    this.#language = language;
    this.#alternates = spec.alternates ?? {};
    if (weight !== undefined && 'wght' in face.getAxisInfos()) {
      this.#font.setVariations([new hb.Variation('wght', weight)]);
    }
    this.#tags = new Set(face.getTableFeatureTags('GSUB'));
    this.unitsPerEm = face.upem / scale;
    this.ref = { key, file, unitsPerEm: this.unitsPerEm };
    if (scale !== 1) this.ref.scale = scale;
    if (weight !== undefined) this.ref.weight = weight;
  }

  /** `features` is a space-separated list in HarfBuzz syntax, e.g. `"smcp onum -liga"`. */
  shape(text: string, features: string): Shaped {
    let cache = this.#shaped.get(features);
    if (!cache) this.#shaped.set(features, (cache = new Map()));
    const hit = cache.get(text);
    if (hit) return hit;

    let list = this.#features.get(features);
    if (!list) {
      list = features
        .split(' ')
        .filter(Boolean)
        .map((f) => {
          const feature = hb.Feature.fromString(f);
          if (!feature) throw new Error(`Malformed OpenType feature "${f}"`);
          return feature;
        });
      this.#features.set(features, list);
    }

    const buffer = this.#buffer;
    buffer.reset();
    buffer.addText(text);
    buffer.guessSegmentProperties();
    buffer.setLanguage(this.#language);
    hb.shape(this.#font, buffer, list);
    const shaped: Shaped = { glyphs: [], advances: [], dxs: [], dys: [], clusters: [], width: 0 };
    for (const g of buffer.getGlyphInfosAndPositions()) {
      shaped.glyphs.push(this.#alternates[g.codepoint] ?? g.codepoint);
      shaped.clusters.push(g.cluster);
      shaped.advances.push(g.xAdvance ?? 0);
      shaped.dxs.push(g.xOffset ?? 0);
      shaped.dys.push(g.yOffset ?? 0);
      shaped.width += g.xAdvance ?? 0;
    }
    cache.set(text, shaped);
    return shaped;
  }

  /** Whether every visible character of `text` has a glyph. */
  covers(text: string): boolean {
    for (const char of text) {
      let known = this.#known.get(char);
      if (known === undefined) {
        known = INVISIBLE.test(char) || this.has(char);
        this.#known.set(char, known);
      }
      if (!known) return false;
    }
    return true;
  }

  hasFeature(tag: string): boolean {
    return this.#tags.has(tag);
  }

  has(char: string): boolean {
    return this.#font.glyph(char.codePointAt(0)!) !== undefined;
  }

  advance(glyph: number): number {
    return this.#font.glyphHAdvance(glyph);
  }

  bounds(glyph: number): GlyphBounds {
    let bounds = this.#bounds.get(glyph);
    if (!bounds) this.#bounds.set(glyph, (bounds = this.#boundsOf(glyph)));
    return bounds;
  }

  #boundsOf(glyph: number): GlyphBounds {
    const e = this.#font.glyphExtents(glyph);
    if (!e) return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 };
    // HarfBuzz gives the top edge and a negative height.
    return {
      xMin: e.xBearing,
      xMax: e.xBearing + e.width,
      yMin: e.yBearing + e.height,
      yMax: e.yBearing,
    };
  }

  /** SVG path data, y up. */
  outline(glyph: number): string {
    return this.#font.glyphToPath(glyph);
  }
}

/** Loads each distinct file once and builds the faces that `sources` describe. */
export async function loadFaces(
  sources: readonly FaceSource[],
  loadFont: FontLoader,
  language?: string,
): Promise<Map<string, Face>> {
  const files = new Map<string, Promise<ArrayBuffer>>();
  for (const { file } of sources) if (!files.has(file)) files.set(file, loadFont(file));
  const result = new Map<string, Face>();
  for (const source of sources) {
    result.set(source.key, new Face(source, await files.get(source.file)!, language));
  }
  return result;
}
