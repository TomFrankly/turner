// The handwritten list of the notes in a folder, as text on ruled paper. Lengths are in cm.

/** From one rule to the next, however many lines there are: longer lists scroll. */
export const PITCH = 1.34;
/** Size of the letters. */
export const LETTERS = 1.07;
/** Between title and date. */
const GAP = 0.7;
/** Of the second line of a title. */
const INDENT = 0.7;

export interface Entry {
  id: string;
  title: string;
  /** As it is to be written, or nothing. */
  date: string;
  /** Not a note yet. */
  blank?: boolean;
}

/** One ruled line of the page. A long title goes on in a second. */
export interface Row {
  /** Number of the entry. */
  entry: number;
  text: string;
  indent: number;
  date: string;
}

export type Measure = (text: string) => number;

/** Places where a text may be broken: behind spaces, and between words of languages that have none. */
function pieces(text: string): string[] {
  const words = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)];
  const parts: string[] = [];
  for (const { segment } of words) {
    const last = parts.at(-1);
    // Whatever follows a letter without a space belongs to it, unless it is ideographic.
    const joined =
      last !== undefined &&
      !/\s$/.test(last) &&
      !/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]$/.test(last);
    const closes = /^[\s\p{Pe}\p{Pf}\p{Po}]/u.test(segment);
    if (joined || (last !== undefined && closes)) parts[parts.length - 1] = last + segment;
    else parts.push(segment);
  }
  return parts;
}

function shorten(text: string, width: number, measure: Measure): string {
  if (measure(text) <= width) return text;
  const letters = [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment);
  let [low, high] = [0, letters.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(`${letters.slice(0, middle).join('').trimEnd()}…`) <= width) low = middle;
    else high = middle - 1;
  }
  return `${letters.slice(0, low).join('').trimEnd()}…`;
}

/** Writes a list down, on two lines where a title needs them and with an ellipsis where these do not do. */
export function writeList(entries: readonly Entry[], width: number, measure: Measure): Row[] {
  // Dates stand in a column of their own, if there are any.
  const column = Math.max(0, ...entries.map(({ date }) => (date ? measure(date) + GAP : 0)));
  return entries.flatMap(({ title, date }, entry): Row[] => {
    const text = title.trim().replace(/\s+/g, ' ');
    const first = width - (date ? column : 0);
    if (measure(text) <= first) return [{ entry, text, indent: 0, date }];
    const parts = pieces(text);
    let count = 0;
    while (
      measure(
        parts
          .slice(0, count + 1)
          .join('')
          .trimEnd(),
      ) <= first
    )
      count++;
    // A word that is wider than the page.
    if (!count) return [{ entry, text: shorten(text, first, measure), indent: 0, date }];
    const rest = parts.slice(count).join('');
    return [
      { entry, text: parts.slice(0, count).join('').trimEnd(), indent: 0, date },
      { entry, text: shorten(rest, width - INDENT, measure), indent: INDENT, date: '' },
    ];
  });
}

/** The dates of notes as they are written in a list: with their year only if it is not the same for all. */
export function writeDates(dates: readonly (string | undefined)[], locale?: string): string[] {
  const days = dates.map((date) => {
    const day = date ? new Date(date) : null;
    return day && !Number.isNaN(day.getTime()) ? day : null;
  });
  const years = new Set(days.flatMap((day) => day?.getUTCFullYear() ?? []));
  const format = new Intl.DateTimeFormat(locale, {
    month: 'short',
    ...(years.size > 1 ? { year: 'numeric' } : { day: 'numeric' }),
    timeZone: 'UTC',
  });
  return days.map((day) => (day ? format.format(day) : ''));
}
