import type { ShelfBook } from '@turner/core';
import type { FiledNote, FilingTag } from '@turner/library';

const TAGS: [title: string, emoji: string, color?: string][] = [
  ['Garden', '🌿', '#6f9a5b'],
  ['Kitchen', '🍲', '#c9683f'],
  ['Reading', '📚', '#5b7fa6'],
  ['Travel', '🧭', '#3f9c94'],
  ['Workshop', '🔧', '#8a8f98'],
  ['Music', '🎻', '#9a6bb0'],
  ['House and repairs', '🏡', '#c99a3a'],
  ['Ideas', '💡', '#e0c04a'],
  ['Birds', '🐦', '#6aa0c8'],
  ['Letters', '✉️', '#b06a6a'],
  ['Weather', '⛅', '#7d93b0'],
  ['Accounts', '🧾', '#7c8a6a'],
];
const OPENINGS =
  'Apples Bread Cabinet Dahlias Early Fences Glazing Hinges Ink Jam Kettles Ladders Maps Notes Oil Paint Quinces Roof Seeds Tiles Under Violin Walks Yeast Zinnias'.split(
    ' ',
  );
const ENDINGS = [
  'for the spring',
  'and what to do next',
  'from the market',
  'in the old barn',
  'before the frost',
  'by the window',
  'to try again',
  '',
];
const SIGNS = ['🌱', '📌', '🍞', '🪵', '🎼', '🧵', '🔑'];

/** Titles that are harder to set, among the others. */
const UNUSUAL = [
  'Which of the apple trees along the north wall were grafted, and what onto, as far as anyone knows',
  '茶园里的春天',
  'Crème brûlée à la façon de l’été, façonnée à Łódź',
  'Überraschungskuchenrezeptsammlungsverzeichnisnachtrag',
  'Зимний сад',
];

/** Invented notes and tags. The first of each are the same however many are asked for. */
export function invent(notes: number, tags: number): { notes: FiledNote[]; tags: FilingTag[] } {
  const chosen = Array.from({ length: tags }, (_, i): FilingTag => {
    const [title, emoji, color] = TAGS[i % TAGS.length]!;
    const round = Math.floor(i / TAGS.length);
    return {
      id: `tag-${i}`,
      title: round ? `${title} ${round + 1}` : title,
      icon: { emoji },
      ...(color && { color }),
    };
  });
  return {
    tags: chosen,
    notes: Array.from({ length: notes }, (_, i): FiledNote => {
      const opening = OPENINGS[(i * 7) % OPENINGS.length]!;
      const ending = ENDINGS[(i * 5 + Math.floor(i / 25)) % ENDINGS.length]!;
      const book: ShelfBook = {
        id: `note-${i}`,
        title:
          i % 9 === 4
            ? UNUSUAL[Math.floor(i / 9) % UNUSUAL.length]!
            : `${opening} ${ending}`.trim(),
        author: '',
        ...(i % 5 !== 2 && {
          date: new Date(Date.UTC(2024, 0, 3 + i * 2)).toISOString().slice(0, 10),
        }),
        wordCount: 90 + ((i * 7919) % 14000),
        ...(i % 3 === 0 && { icon: { emoji: SIGNS[i % SIGNS.length]! } }),
      };
      // The first tags are used most, some notes have two, and a few none. The last tag stays empty.
      const first = Math.floor(((i * 0.618) % 1) ** 1.5 * Math.max(1, tags - 1));
      const tagIds = i % 23 === 5 ? [] : [`tag-${first}`];
      if (i % 6 === 1 && tags > 2) tagIds.push(`tag-${(first + 1) % (tags - 1)}`);
      return { book, tagIds };
    }),
  };
}
