import type { NotionDate } from './notion.ts';

const SHAPE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/;

/** The clock time as written, whatever its zone, so that a date never shifts by a day. */
function wallClock(text: string | null | undefined): { at: Date; timed: boolean } | null {
  const m = SHAPE.exec(text ?? '');
  if (!m) return null;
  const at = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0)));
  return { at, timed: m[4] !== undefined };
}

/** A date or range in words: "24 February 2026", or as the language has it. */
export function dateInWords(date: NotionDate, language: string): string {
  const start = wallClock(date.start);
  const end = wallClock(date.end);
  if (!start) return date.start ?? '';
  const timed = start.timed || (end?.timed ?? false);
  const format = new Intl.DateTimeFormat(intlLocale(language), {
    dateStyle: 'long',
    ...(timed && { timeStyle: 'short' }),
    timeZone: 'UTC',
  });
  const text = end ? format.formatRange(start.at, end.at) : format.format(start.at);
  return text.replace(/\s+/g, ' ');
}

/** The language itself if the runtime knows it, or English. */
export function intlLocale(language: string): string {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(language)[0] ?? 'en';
  } catch {
    return 'en';
  }
}
