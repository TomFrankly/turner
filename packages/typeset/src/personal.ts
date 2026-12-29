import * as hb from 'harfbuzzjs';
import { handwriting, type TypeFamily } from './style.ts';
import type { FontLoader } from './fonts.ts';

/** Why a file cannot be used as a typeface, in words for the person who chose it. */
export class FontFileError extends Error {
  override name = 'FontFileError';
}

/** A font file that somebody has brought along, such as one made from their own handwriting. */
export interface PersonalFont {
  /** What the file calls itself. */
  name: string;
  family: TypeFamily;
  /** Under this name `family` refers to `data`. The same for the same bytes. */
  file: string;
  data: ArrayBuffer;
  /** Letters, figures and common marks it lacks, which other fonts have to supply. */
  missing: string;
}

const MAX_SIZE = 30 * 1024 * 1024;
const BASIC =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,;:!?\'"()-&éèêëàâäáñçöôóüûúíîïß';
/** All bundled hands have this x-height too, in ems. */
const X_HEIGHT = 0.43;

/**
 * Reads a TrueType or OpenType font. It is enlarged or reduced to suit the size of the text and set as
 * handwriting. Throws a `FontFileError` if that is not possible.
 */
export function readPersonalFont(input: ArrayBuffer | Uint8Array, fallbackName = ''): PersonalFont {
  // A copy of its own, so that `data` can be handed to a worker and later changes do no harm.
  const data = new Uint8Array(input).slice().buffer;
  const tables = checkFile(data);
  let font: hb.Font;
  let face: hb.Face;
  try {
    face = new hb.Face(new hb.Blob(data));
    font = new hb.Font(face);
  } catch {
    throw new FontFileError('The font is damaged and cannot be read.');
  }
  const heights = (letters: string, side: (e: hb.GlyphExtents) => number): number => {
    const found: number[] = [];
    for (const letter of letters) {
      const glyph = font.glyph(letter.codePointAt(0)!);
      const extents = glyph === undefined ? undefined : font.glyphExtents(glyph);
      if (extents && extents.height !== 0) found.push(side(extents) / face.upem);
    }
    found.sort((a, b) => a - b);
    return found[Math.floor(found.length / 2)] ?? 0;
  };
  const top = (e: hb.GlyphExtents): number => e.yBearing;
  const x = heights('acemnorsuvwxz', top);
  const tall = heights('bdhklABDEHKMNRT', top);
  if (x <= 0) throw new FontFileError('The font has no small Latin letters.');
  const bottom = -heights('gjpqy', (e) => e.yBearing + e.height);
  // Small letters decide the size, unless the tall ones or the tails would then run into other lines.
  const scale = Math.min(X_HEIGHT / x, 0.95 / tall, bottom > 0 ? 0.85 / bottom : Infinity);
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new FontFileError('The measurements in the font make no sense.');
  }
  const space = font.glyph(0x20);
  const width = space === undefined ? 0 : (font.glyphHAdvance(space) / face.upem) * scale;
  const name =
    nameIn(data, tables) || fallbackName.replace(/\.[a-z0-9]+$/i, '') || 'My handwriting';
  const file = `personal-${fingerprint(data)}`;
  const hand = {
    name,
    file,
    scale: Math.round(scale * 1000) / 1000,
    // The space of such fonts is often none at all, or as wide as a letter.
    wordSpace: Math.round(Math.min(0.42, Math.max(0.24, width)) * 100) / 100,
  };
  const has = (c: string): boolean => font.glyph(c.codePointAt(0)!) !== undefined;
  const missing = Array.from(BASIC).filter((c) => !has(c));
  return { name, family: handwriting(hand), file, data, missing: missing.join('') };
}

/** Serves the files of personal fonts, and leaves the rest to `loadFont`. */
export const withPersonalFonts =
  (loadFont: FontLoader, fonts: readonly Pick<PersonalFont, 'file' | 'data'>[]): FontLoader =>
  async (file) =>
    fonts.find((font) => font.file === file)?.data ?? loadFont(file);

interface Table {
  offset: number;
  length: number;
}

const WRONG_KINDS: Readonly<Record<string, string>> = {
  wOF2: 'This is a WOFF2 file, which is packed for the web. Choose the TTF or OTF file of the same font.',
  wOFF: 'This is a WOFF file, which is packed for the web. Choose the TTF or OTF file of the same font.',
  ttcf: 'This is a collection of several fonts. Choose a file with a single font, TTF or OTF.',
  typ1: 'This is a very old kind of font. Choose a TTF or OTF file.',
};

/** Makes sure that the parts needed are there and lie within the file. */
function checkFile(data: ArrayBuffer): Map<string, Table> {
  if (data.byteLength > MAX_SIZE) {
    throw new FontFileError('The file is too large for a font of one hand: over 30 MB.');
  }
  const view = new DataView(data);
  const tag = (at: number): string =>
    String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));
  const kind = data.byteLength >= 12 ? tag(0) : '';
  if (kind in WRONG_KINDS) throw new FontFileError(WRONG_KINDS[kind]!);
  if (!['\0\x01\0\0', 'OTTO', 'true'].includes(kind)) {
    throw new FontFileError('This is not a font file. Choose a TTF or OTF file.');
  }
  const tables = new Map<string, Table>();
  const count = view.getUint16(4);
  const cut = 'The font is incomplete. Try to download or export it again.';
  if (12 + 16 * count > data.byteLength) throw new FontFileError(cut);
  for (let i = 0; i < count; i++) {
    const at = 12 + 16 * i;
    const table = { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) };
    if (table.offset + table.length > data.byteLength) throw new FontFileError(cut);
    tables.set(tag(at), table);
  }
  for (const needed of ['head', 'cmap', 'hhea', 'hmtx', 'maxp']) {
    if (!tables.has(needed))
      throw new FontFileError(`The font is damaged: it has no "${needed}" table.`);
  }
  if (!['glyf', 'CFF ', 'CFF2'].some((outlines) => tables.has(outlines))) {
    throw new FontFileError('The font has no outlines, only pictures of its letters.');
  }
  const head = tables.get('head')!;
  const upem = head.length >= 20 ? view.getUint16(head.offset + 18) : 0;
  if (upem < 16 || upem > 16384) {
    throw new FontFileError('The font is damaged: the size of its letters is not given.');
  }
  return tables;
}

/** The family name from the `name` table: https://learn.microsoft.com/typography/opentype/spec/name */
function nameIn(data: ArrayBuffer, tables: Map<string, Table>): string {
  const table = tables.get('name');
  if (!table || table.length < 6) return '';
  const view = new DataView(data, table.offset, table.length);
  const strings = view.getUint16(4);
  let found = '';
  for (let i = 0; i < view.getUint16(2) && 6 + 12 * (i + 1) <= table.length; i++) {
    const at = 6 + 12 * i;
    const [platform, , , id, length, offset] = [0, 2, 4, 6, 8, 10].map((n) =>
      view.getUint16(at + n),
    );
    // 16 is the family without its style; 1 has to do if it is missing.
    if ((id !== 1 && id !== 16) || (id === 1 && found)) continue;
    if (strings + offset! + length! > table.length) continue;
    const bytes = new Uint8Array(data, table.offset + strings + offset!, length);
    const text = new TextDecoder(platform === 1 ? 'macintosh' : 'utf-16be').decode(bytes);
    if (text.trim())
      found = text
        .replace(/\p{Cc}/gu, '')
        .trim()
        .slice(0, 60);
  }
  return found;
}

/** FNV-1a, 32 bits. */
function fingerprint(data: ArrayBuffer): string {
  let hash = 0x811c9dc5;
  for (const byte of new Uint8Array(data)) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}
