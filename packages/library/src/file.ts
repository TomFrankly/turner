import type { BookIcon, ShelfBook } from '@turner/core';
import { chance } from './hash.ts';
import { compareText, fold, sortTitle } from './names.ts';

export interface FilingTag {
  id: string;
  title: string;
  icon?: BookIcon;
  /** CSS colour. */
  color?: string;
}

export interface FiledNote {
  book: ShelfBook;
  /** Ids of tags. Those that are not among the tags given are passed over. */
  tagIds: readonly string[];
}

export interface FolderPlan {
  /** Stays the same as long as the folder begins at the same letter of the same drawer. */
  id: string;
  /** What its tab says: "A–C", "S", "#–B", "Sa–Sl" or "Mee 2". */
  label: string;
  /** CSS colour of the card. */
  color: string;
  /** Never empty, in the order in which they are filed. */
  bookIds: readonly string[];
}

export interface DrawerPlan {
  /** The tag's id, or `UNFILED_DRAWER`. */
  id: string;
  title: string;
  icon?: BookIcon;
  /** The tag's colour. */
  color?: string;
  folders: readonly FolderPlan[];
  /** Notes in the drawer. */
  count: number;
}

export interface Filing {
  drawers: readonly DrawerPlan[];
}

export interface FilingOptions {
  /** Title of the drawer for notes without a tag. Default "Unfiled". */
  unfiled?: string;
}

/** The id of the drawer for notes without a tag, which is last, and is there only if it holds any. */
export const UNFILED_DRAWER = 'unfiled';

/** Card as stationers sell it: buff, blue, green, yellow, salmon and grey. */
const STOCK = ['#e2c48d', '#9db8c9', '#a9bf98', '#e9d27c', '#dfa68f', '#c2bdb2'] as const;

/** A folder of more or fewer notes than this is a poor one. */
const FEWEST = 4;
const MOST = 12;
const IDEAL = 8;
/** One letter with more notes than this is divided. */
const TOO_MANY = 20;
const LONGEST_PREFIX = 3;

/** Files notes in one drawer per tag, and in folders by title. The result does not depend on the order of the input. */
export function file(
  notes: readonly FiledNote[],
  tags: readonly FilingTag[],
  { unfiled = 'Unfiled' }: FilingOptions = {},
): Filing {
  const contents = new Map(tags.map(({ id }) => [id, new Map<string, Heading>()]));
  const loose = new Map<string, Heading>();
  for (const { book, tagIds } of notes) {
    const places = tagIds.flatMap((id) => contents.get(id) ?? []);
    const entry = heading(book);
    for (const drawer of places.length > 0 ? places : [loose]) drawer.set(book.id, entry);
  }

  const unique = [...new Map(tags.map((tag) => [tag.id, tag])).values()];
  const drawers = unique
    .sort((a, b) => compareText(a.title, b.title) || byCode(a.title, b.title) || byCode(a.id, b.id))
    .map(({ id, title, icon, color }): DrawerPlan => ({
      ...drawer(id, title.trim() || 'Untitled', contents.get(id)!),
      ...(icon && { icon }),
      ...(color && { color }),
    }));
  if (loose.size > 0) drawers.push(drawer(UNFILED_DRAWER, unfiled, loose));
  return { drawers };
}

interface Heading {
  id: string;
  /** What the note is filed under, in lower case and without accents. */
  words: string;
  /** Its first letter, or `SYMBOLS`. */
  initial: string;
}

const SYMBOLS = '#';

/** Letters that are not a plain letter with an accent, but are filed as if they were. */
const PLAIN: Record<string, string> = { æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th' };

function heading({ id, title, language }: ShelfBook): Heading {
  const words = fold(sortTitle(title, language)).replace(/[æœøłđðþ]/g, (letter) => PLAIN[letter]!);
  const first = String.fromCodePoint(words.codePointAt(0) ?? 0x23);
  return { id, words, initial: /\p{L}/u.test(first) ? first : SYMBOLS };
}

const byCode = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1);

function inOrder(a: Heading, b: Heading): number {
  const symbols = Number(b.initial === SYMBOLS) - Number(a.initial === SYMBOLS);
  // The initials by themselves, since a collation may let what follows decide between two alike.
  return (
    symbols ||
    compareText(a.initial, b.initial) ||
    byCode(a.initial, b.initial) ||
    compareText(a.words, b.words) ||
    byCode(a.words, b.words) ||
    byCode(a.id, b.id)
  );
}

function drawer(
  id: string,
  title: string,
  notes: ReadonlyMap<string, Heading>,
): Pick<DrawerPlan, 'id' | 'title' | 'folders' | 'count'> {
  const sorted = [...notes.values()].sort(inOrder);
  // Each drawer begins with a colour of its own.
  const start = Math.floor(chance(`${id}#stock`) * STOCK.length);
  const taken = new Set<string>();
  const folders = divide(sorted, 1).map(({ first, last, part, notes }, i): FolderPlan => {
    let key = `${id}/${first}${part ? `.${part}` : ''}`;
    // Numbers within words can bring the same beginning up twice.
    while (taken.has(key)) key += '+';
    taken.add(key);
    const range = first === last ? capital(first) : `${capital(first)}–${capital(last)}`;
    return {
      id: key,
      label: part ? `${range} ${part}` : range,
      color: STOCK[(start + i) % STOCK.length]!,
      bookIds: notes.map((note) => note.id),
    };
  });
  return { id, title, folders, count: sorted.length };
}

interface Section {
  /** The beginnings of the first and the last title. */
  first: string;
  last: string;
  /** Counted from 1, where titles that begin alike fill several folders. */
  part?: number;
  notes: Heading[];
}

/** Divides sorted notes where the first `length` letters of the title change. */
function divide(notes: readonly Heading[], length: number): Section[] {
  const out: Section[] = [];
  let few: Section[] = [];
  for (const run of runs(notes, length)) {
    if (run.notes.length <= TOO_MANY) {
      few.push(run);
      continue;
    }
    out.push(...join(few));
    few = [];
    if (length < LONGEST_PREFIX && run.first !== SYMBOLS)
      out.push(...divide(run.notes, length + 1));
    else out.push(...cut(run));
  }
  return [...out, ...join(few)];
}

function runs(notes: readonly Heading[], length: number): Section[] {
  const out: Section[] = [];
  for (const note of notes) {
    const start =
      note.initial === SYMBOLS ? SYMBOLS : [...note.words].slice(0, length).join('').trim();
    const last = out.at(-1);
    if (last?.first === start) last.notes.push(note);
    else out.push({ first: start, last: start, notes: [note] });
  }
  return out;
}

/** Joins neighbours so that the folders are as near as they can be to the ideal size. */
function join(sections: readonly Section[]): Section[] {
  const total = sections.reduce((sum, { notes }) => sum + notes.length, 0);
  if (total === 0) return [];
  if (total <= MOST) return [merge(sections)];
  /** For the first `i` sections: the least cost, and where their last folder begins. */
  const best = [{ cost: 0, from: 0 }];
  for (let end = 1; end <= sections.length; end++) {
    let size = 0;
    let choice = { cost: Infinity, from: end - 1 };
    for (let from = end - 1; from >= 0; from--) {
      size += sections[from]!.notes.length;
      if (size > TOO_MANY && from < end - 1) break;
      const cost = best[from]!.cost + costOf(size);
      if (cost < choice.cost) choice = { cost, from };
    }
    best.push(choice);
  }
  const out: Section[] = [];
  for (let end = sections.length; end > 0; end = best[end]!.from)
    out.unshift(merge(sections.slice(best[end]!.from, end)));
  return out;
}

const costOf = (size: number): number =>
  (size - IDEAL) ** 2 + 40 * Math.max(0, FEWEST - size, size - MOST);

const merge = (sections: readonly Section[]): Section => ({
  first: sections[0]!.first,
  last: sections.at(-1)!.last,
  notes: sections.flatMap(({ notes }) => notes),
});

/** Divides what the alphabet cannot into equal parts. */
function cut(section: Section): Section[] {
  const { notes } = section;
  const parts = Math.ceil(notes.length / MOST);
  const from = (part: number) => Math.round((part * notes.length) / parts);
  return Array.from({ length: parts }, (_, i) => ({
    ...section,
    part: i + 1,
    notes: notes.slice(from(i), from(i + 1)),
  }));
}

const capital = (text: string): string => {
  const [first = '', ...rest] = text;
  return first.toUpperCase() + rest.join('');
};
