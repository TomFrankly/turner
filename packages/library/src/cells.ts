import type { BookIcon } from '@turner/core';

/**
 * Reads values as databases deliver them. A cell may be a plain value (SQLite, CSV, JSON) or a property object as
 * Notion's custom block SDK and REST API return it: `{ type: 'number', number: 362 }`. Every reader returns
 * undefined for what it can't make sense of.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Takes the value out of a property object. Formulas and rollups may nest one inside another. */
function unwrap(cell: unknown): unknown {
  let value = cell;
  for (let depth = 0; depth < 4 && isRecord(value) && typeof value.type === 'string'; depth++) {
    // Files and rich text have a `type` too, but they are read as a whole.
    if (['text', 'mention', 'equation', 'file', 'external'].includes(value.type)) break;
    // The value of a `rich_text` is under `richText` in the SDK and under `rich_text` in the REST API.
    const camel = value.type.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());
    const key = camel in value ? camel : value.type;
    if (value.restricted === true || !(key in value)) return undefined;
    value = value[key];
  }
  return value;
}

export function readText(cell: unknown): string | undefined {
  const value = unwrap(cell);
  const text = Array.isArray(value)
    ? value.every(isRichText)
      ? value.map(plain).join('')
      : value.map(plain).filter(Boolean).join(', ')
    : plain(value);
  return text.replace(/\s+/g, ' ').trim() || undefined;
}

const isRichText = (item: unknown): boolean =>
  isRecord(item) && ('plainText' in item || 'plain_text' in item || 'text' in item);

function plain(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  if (!isRecord(value)) return '';
  // Rich text, select options, people and dates, in that order.
  for (const key of ['plainText', 'plain_text', 'text', 'content', 'name', 'start']) {
    const inner = value[key];
    if (typeof inner === 'string') return inner;
    if (isRecord(inner)) return plain(inner);
  }
  const inner = unwrap(value);
  return inner === value || inner === undefined ? '' : plain(inner);
}

/** The first number in the cell: "1,225 pp." is 1225. */
export function readNumber(cell: unknown): number | undefined {
  const value = unwrap(cell);
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const text = readText(value);
  // Thousands may be set apart by commas, points or spaces, as long as they come in threes.
  const match = text && /-?\d{1,3}(?:[,.\s\u202f]\d{3})+(?!\d)|-?\d+(?:[.,]\d+)?/.exec(text)?.[0];
  if (!match) return undefined;
  const grouped = /^-?\d{1,3}(?:[,.\s\u202f]\d{3})+$/.test(match);
  return Number(grouped ? match.replace(/[^\d-]/g, '') : match.replace(',', '.'));
}

export function readPositive(cell: unknown): number | undefined {
  const value = readNumber(cell);
  return value !== undefined && value > 0 ? value : undefined;
}

/** Years before the common era are negative. Reads dates, "c. 1605", "[1813]" and "8th century BC". */
export function readYear(cell: unknown): number | undefined {
  const value = unwrap(cell);
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    return Number.isNaN(year) ? undefined : year;
  }
  if (typeof value === 'number') return plausibleYear(value);
  const text = readText(value);
  if (!text) return undefined;
  const before = /\bb\.?\s?c(?:\.?\s?e)?\b/i.test(text) ? -1 : 1;
  const century = /(\d{1,2})(?:st|nd|rd|th)\s+c(?:ent(?:ury|\.)?|\.)?/i.exec(text);
  if (century) return before * (Number(century[1]) * 100 - 50);
  const digits =
    /(?<!\d)\d{4}(?!\d)/.exec(text)?.[0] ?? /(?<!\d)-?\d{1,3}(?!\d)/.exec(text)?.[0] ?? '';
  return digits ? plausibleYear(before * Number(digits)) : undefined;
}

const plausibleYear = (year: number): number | undefined =>
  Number.isInteger(year) && year !== 0 && year > -4000 && year < 3000 ? year : undefined;

/** A day, or a moment, as ISO 8601. Other ways of writing a date are not guessed at: 3/4 is two different days. */
export function readDate(cell: unknown): string | undefined {
  const value = unwrap(cell);
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString().slice(0, 10);
  const text = readText(value);
  const written = text && /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d\S*)?$/.test(text);
  return written && !Number.isNaN(Date.parse(text)) ? text.replace(' ', 'T') : undefined;
}

/** An emoji, or the address of a picture. Reads the icon of a Notion page too. */
export function readIcon(cell: unknown): BookIcon | undefined {
  const value = unwrap(cell);
  // One without a picture has only a name, which is no address.
  if (isRecord(cell) && cell.type === 'custom_emoji' && !(isRecord(value) && value.url))
    return undefined;
  const text = readText(value);
  if (
    text &&
    text.length <= 24 &&
    /^[\p{Emoji}\p{Emoji_Component}]+$/u.test(text) &&
    !/^[\d#*]+$/.test(text)
  )
    return { emoji: text };
  const url = readUrl(value);
  return url ? { url } : undefined;
}

/** A length in centimetres. Bare numbers are taken to be centimetres already. */
export function readLength(cell: unknown): number | undefined {
  const value = readPositive(cell);
  if (value === undefined) return undefined;
  const unit = /\d\s*(mm|cm|in(?:ch(?:es)?)?\b|["”])/i
    .exec(readText(cell) ?? '')?.[1]
    ?.toLowerCase();
  if (!unit || unit === 'cm') return value;
  return unit === 'mm' ? value / 10 : value * 2.54;
}

/** An address of a file or page: text, or the first available entry of a files property. */
export function readUrl(cell: unknown): string | undefined {
  const value = unwrap(cell);
  for (const item of Array.isArray(value) ? value : [value]) {
    const url = isRecord(item) ? fileUrl(item) : undefined;
    if (url) return safeUrl(url);
  }
  const text = readText(value);
  return text && safeUrl(text);
}

function fileUrl(item: Record<string, unknown>): string | undefined {
  for (const key of ['file', 'external']) {
    const inner = item[key];
    if (isRecord(inner) && typeof inner.url === 'string') return inner.url;
  }
  return typeof item.url === 'string' ? item.url : undefined;
}

/** Relative addresses pass; schemes that could run code, and text that is no address, do not. */
function safeUrl(url: string): string | undefined {
  const text = url.trim();
  if (/^(?:https?:\/\/|blob:|data:image\/)/i.test(text)) return text;
  if (/^[a-z][a-z\d+.-]*:/i.test(text) || /\s/.test(text)) return undefined;
  return /[/.]/.test(text) ? text : undefined;
}

export function readBoolean(cell: unknown): boolean | undefined {
  const value = unwrap(cell);
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === 0) return value === 1;
  const text = readText(value)?.toLowerCase();
  if (text && /^(?:true|yes|y|1|x|✓)$/.test(text)) return true;
  return text && /^(?:false|no|n|0)$/.test(text) ? false : undefined;
}
