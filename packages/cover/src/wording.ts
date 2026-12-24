import type { ShelfBook } from '@turner/core';

/** What a book is, as far as its cover is concerned. */
export type BookKind = 'literature' | 'essay' | 'brief' | 'notes' | 'checklist';

/** The words of a cover, taken apart so that each can be set at its own size. */
export interface CoverWords {
  title: string;
  subtitle?: string;
  /** What kind of thing it is, where the title began by saying so: "Brief", "Meeting notes". */
  kicker?: string;
  author?: string;
  category?: string;
  /** Written out, in the book's own language. */
  date?: string;
  /** For the foot of a spine: a surname, or else a year or category. */
  spineName?: string;
}

const EMOJI =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)\p{Emoji_Modifier}?(?:[\u{E0020}-\u{E007F}]+)?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)/gu;

const GENERIC =
  /^(?:(?:meeting|weekly|daily|monthly|project|team|client|field|reading|lecture|trip|travel|launch|board|interview)\s+)*(?:briefs?|briefing|notes?|meeting|minutes|agenda|memo|draft|summary|report|proposal|plan|review|interview|check-?list|to-?do|recipe|journal|log|idea|essay|letter|re|fwd?|sync|call|project|research|retro(?:spective)?|decision|spec|guide|how to|faq|wip|template)$/i;

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/;

/** The emoji that a title contains, which are not lettering: the first can serve as the book's emblem. */
export const emojiIn = (text: string): string[] => text.match(EMOJI) ?? [];

export function wordsOf(book: ShelfBook): CoverWords {
  const whole = tidy(book.title);
  const bare = tidy(whole.replace(EMOJI, ' '));
  // A title of emoji alone has no other words to offer.
  let title = /[\p{L}\p{N}]/u.test(bare) ? bare : whole || 'Untitled';

  let date = book.date;
  const dated = ISO_DATE.exec(title);
  if (dated) {
    const rest = tidy(title.replace(ISO_DATE, ' ').replace(/\(\s*\)|\[\s*\]/g, ' ')).replace(
      /^[\s:,|–—-]+|[\s:,|–—-]+$/g,
      '',
    );
    if (/\p{L}/u.test(rest)) {
      date ??= dated[0];
      title = rest;
    }
  }

  const { head, tail } = split(title);
  const generic = tail !== undefined && GENERIC.test(head);
  const author = authorName(book.author);
  const category = tidy(book.category ?? '') || undefined;
  const written = date ? writeDate(date, book.language) : undefined;
  return {
    title: generic ? tail : head,
    ...(tail && !generic && { subtitle: tail }),
    ...(generic && { kicker: head }),
    ...(author && { author }),
    ...(category && { category }),
    ...(written && { date: written }),
    ...defined('spineName', author ? surname(author) : (yearOf(date) ?? category)),
  };
}

export function kindOf(book: ShelfBook, words = wordsOf(book)): BookKind {
  const category = words.category ?? '';
  const known = kindNamed(category);
  if (known) return known;
  // The titles of published books are no guide: "Notes from Underground" is not a page of notes.
  if (book.text?.kind === 'gutenberg' || (book.author.trim() && book.year)) return 'literature';
  const named = kindNamed(`${words.kicker ?? ''} ${words.title}`);
  if (named) return named;
  return book.author.trim() ? 'essay' : 'notes';
}

function kindNamed(text: string): BookKind | undefined {
  if (/\b(?:check-?lists?|to-?dos?|packing|shopping|errands|tasks?)\b/i.test(text)) {
    return 'checklist';
  }
  if (
    /\b(?:briefs?|briefings?|meetings?|minutes|agenda|1:1|stand-?up|sync|retro(?:spective)?|proposals?|reports?|memos?|kick-?off|clients?|projects?|work)\b/i.test(
      text,
    )
  ) {
    return 'brief';
  }
  if (/\b(?:notes?|journal|diary|ideas?|drafts?|recipes?|logs?|scraps?)\b/i.test(text))
    return 'notes';
  if (
    /\b(?:essays?|philosophy|scien(?:ce|tific)|history|stud(?:y|ies)|research|papers?|biograph)/i.test(
      text,
    )
  ) {
    return /science fiction/i.test(text) ? 'literature' : 'essay';
  }
  if (
    /\b(?:fiction|novels?|poe(?:try|ms)|stories|gothic|myster|adventure|child|drama|plays?|classics?)/i.test(
      text,
    )
  ) {
    return 'literature';
  }
  return undefined;
}

/** Separates "Frankenstein; or, The Modern Prometheus" and "Brief: Harbour festival" at the joint. */
function split(title: string): { head: string; tail?: string } {
  const match =
    /^(.{2,70}?)(?:\s*;\s+|\s*[:：]\s+|：|\s+[–—-]\s+|\s+\|\s+|,\s+(?=or,?\s+(?:the|a)\b))(.{2,})$/iu.exec(
      title,
    ) ?? /^(.{3,70}?)\s+\(([^()]{2,})\)$/u.exec(title);
  if (!match) return { head: title };
  const tail = match[2]!;
  return { head: match[1]!, tail: tail.charAt(0).toLocaleUpperCase() + tail.slice(1) };
}

const tidy = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** Turns "Wharton, Edith" round, but not a list of authors or a suffix. */
function authorName(author: string): string {
  const name = tidy(author);
  const parts = name.split(/\s*,\s*/);
  if (parts.length !== 2 || /^(?:jr|sr|[ivx]+|ph\.?d|m\.?d|esq)\.?$/i.test(parts[1]!)) return name;
  const [last, first] = parts as [string, string];
  if (/\s/.test(last) && /\s/.test(first) && !/^(?:de|du|la|le|van|von|del?)\b/i.test(last))
    return name;
  return `${first} ${last}`;
}

/** The part of a name by which a book is shelved. */
export function surname(author: string): string {
  const first = author.split(/\s*(?:;|,|&|\s(?:and|et|und|y)\s)\s*/)[0]!.replace(/\s*\(.*\)/, '');
  const names = first.split(' ');
  while (names.length > 1 && /^(?:jr|sr|[ivx]+|esq)\.?$/i.test(names.at(-1)!)) names.pop();
  const particle = names.findIndex(
    (name, i) => i > 0 && i < names.length - 1 && /^(?:van|von|de|du|le|la|di|da|del)$/i.test(name),
  );
  return particle > 0 ? names.slice(particle).join(' ') : names.at(-1)!;
}

function writeDate(iso: string, language = 'en'): string | undefined {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!day) return undefined;
  const time = Date.UTC(+day[1]!, +day[2]! - 1, +day[3]!);
  const format = (locale: string) =>
    new Date(time).toLocaleDateString(locale, {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  // English dates are written day first here, as on a title page.
  try {
    return format(/^en\b/i.test(language) ? 'en-GB' : language);
  } catch {
    return format('en-GB');
  }
}

const yearOf = (iso: string | undefined) => iso && /^\d{4}/.exec(iso)?.[0];

const defined = <K extends string>(key: K, value: string | undefined) =>
  (value ? { [key]: value } : {}) as { [P in K]?: string };
