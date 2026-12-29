import { dateHits, loadNaturalDates } from '@parasolui/editor';
import type { BookIcon, Mention } from '@turner/core';

export { loadNaturalDates };

/** A note that can be mentioned, as the host of the writing knows it. */
export interface Known {
  id: string;
  title: string;
  icon?: BookIcon;
}

export interface Mentioning {
  text: string;
  mention: Mention;
}

/** More of them are found by typing more letters. */
const MOST = 8;

const pad = (n: number): string => String(n).padStart(2, '0');

/** `2026-02-24`, or `2026-02-24T16:30` as the clocks here have it, in words of the language of the book. */
export function dateMention(start: string, language: string): Mentioning {
  const [year, month, day, hour, minute] = start.split(/\D/).map(Number);
  const timed = hour !== undefined;
  const at = new Date(Date.UTC(year!, month! - 1, day!, hour ?? 0, minute ?? 0));
  // The zone keeps the clock as it is written. Mentions that the source already has are worded alike.
  const text = new Intl.DateTimeFormat(localeOf(language), {
    dateStyle: 'long',
    ...(timed && { timeStyle: 'short' }),
    timeZone: 'UTC',
  }).format(at);
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  return {
    text: text.replace(/\s+/g, ' '),
    mention: { type: 'date', start, ...(timed && { timeZone }) },
  };
}

function localeOf(language: string): string {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(language)[0] ?? 'en';
  } catch {
    return 'en';
  }
}

/** Days and times for what has been typed. A mention stays what it is, so "today" is the day it is written on. */
export function dateRows(
  query: string,
  now = new Date(),
): { id: string; label: string; hint: string; start: string }[] {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${day}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return dateHits(query, now).map(({ id, label, hint = '' }) => {
    const said = id.slice('date:'.length);
    return { id, label, hint, start: said === 'today' ? day : said === 'now' ? time : said };
  });
}

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase();

/** Notes with a word that begins like what has been typed. Those whose title begins so are first. */
export function noteRows(notes: readonly Known[], query: string): Known[] {
  const wanted = plain(query.trim());
  const first: Known[] = [];
  const others: Known[] = [];
  for (const note of notes) {
    const title = plain(note.title.trim());
    if (!title) continue;
    if (title.startsWith(wanted)) first.push(note);
    else if (title.split(/[^\p{L}\p{N}]+/u).some((_, i, words) => followsFrom(words, i, wanted)))
      others.push(note);
  }
  return [...first, ...others].slice(0, MOST);
}

const followsFrom = (words: string[], i: number, wanted: string): boolean =>
  words.slice(i).join(' ').startsWith(wanted);
