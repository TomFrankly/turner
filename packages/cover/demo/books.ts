import type { ShelfBook } from '@turner/core';
import library from '../../../books/library.json';
import { banner, type Picture } from './banners.ts';

/** Invented notes, briefs and essays, with every awkwardness that real ones have. */

type Note = Partial<ShelfBook> & {
  title: string;
  picture?: [Picture, width: number, height: number];
};

const NOTES: Note[] = [
  {
    title: 'Brief: Harbour Festival sponsors',
    category: 'Client briefs',
    date: '2026-03-04',
    wordCount: 620,
    icon: { emoji: '⚓' },
  },
  {
    title: 'Brief: Lantern Street reopening',
    category: 'Client briefs',
    date: '2026-04-18',
    wordCount: 900,
    icon: { emoji: '🏮' },
  },
  {
    title: 'Brief: Orchard Museum rebrand',
    category: 'Client briefs',
    date: '2026-05-02',
    wordCount: 14000,
    icon: { emoji: '🍎' },
    picture: ['fruit', 1500, 500],
  },
  {
    title: 'Brief: Night bus timetable',
    category: 'Client briefs',
    date: '2026-06-11',
    wordCount: 9000,
    icon: { emoji: '🚌' },
    picture: ['town', 1500, 400],
  },
  {
    title: 'Weekly planning 2026-02-09',
    category: 'Meetings',
    wordCount: 400,
    icon: { emoji: '📅' },
  },
  {
    title: 'Weekly planning 2026-02-16',
    category: 'Meetings',
    wordCount: 350,
    icon: { emoji: '📅' },
  },
  {
    title: 'Retrospective: the winter release, and what we should have noticed sooner',
    category: 'Meetings',
    author: 'Ines Okafor',
    wordCount: 16000,
  },
  { title: 'Board minutes', category: 'Meetings', date: '2026-01-29', wordCount: 21000 },
  { title: '🚀 Launch checklist', category: 'Checklists', wordCount: 180 },
  { title: 'Packing list', category: 'Checklists', wordCount: 90, icon: { emoji: '🧳' } },
  { title: 'Things to ask the plumber', category: 'Checklists', wordCount: 40 },
  {
    title: 'On keeping a commonplace book',
    author: 'Marguerite Vane',
    category: 'Essays',
    wordCount: 9000,
  },
  { title: 'The slow web', author: 'Tomas Lindqvist', category: 'Essays', wordCount: 12000 },
  {
    title: 'Against efficiency',
    author: 'Marguerite Vane',
    category: 'Essays',
    wordCount: 15000,
    icon: { emoji: '🐌' },
  },
  {
    title: 'What rivers remember',
    author: 'Adaeze Nwosu',
    category: 'Essays',
    wordCount: 22000,
    picture: ['alps', 1600, 640],
  },
  { title: 'Sourdough log', category: 'Kitchen', wordCount: 3000, icon: { emoji: '🍞' } },
  {
    title: 'Preserved lemons',
    category: 'Kitchen',
    wordCount: 300,
    icon: { emoji: '🍋' },
    picture: ['fruit', 1200, 800],
  },
  {
    title: 'Grandmother’s dumplings',
    category: 'Kitchen',
    wordCount: 11000,
    icon: { emoji: '🥟' },
  },
  {
    title: 'Kyoto in November',
    category: 'Travel',
    wordCount: 18000,
    icon: { emoji: '⛩️' },
    picture: ['peach', 1500, 600],
  },
  {
    title: 'Crossing the Atacama',
    category: 'Travel',
    wordCount: 26000,
    picture: ['desert', 1500, 300],
  },
  {
    title: 'Night trains',
    category: 'Travel',
    wordCount: 14000,
    icon: { emoji: '🚂' },
    picture: ['town', 1500, 1000],
  },
  { title: 'Alpine huts', category: 'Travel', wordCount: 9000, picture: ['alps', 320, 80] },
  { title: 'x', wordCount: 12000 },
  { title: 'Untitled', wordCount: 5 },
  {
    title: 'Reading notes: Middlemarch',
    category: 'Notebooks',
    date: '2025-11-02',
    wordCount: 8200,
    icon: { emoji: '🖋️' },
  },
  { title: 'Ideas', category: 'Notebooks', wordCount: 13000, icon: { emoji: '💡' } },
  {
    title: 'Dream journal',
    category: 'Notebooks',
    wordCount: 30000,
    icon: { emoji: '🌙' },
    picture: ['dusk', 1500, 600],
  },
  {
    title: 'Garden diary',
    category: 'Notebooks',
    wordCount: 24000,
    icon: { emoji: '🌱' },
    picture: ['mint', 900, 300],
  },
  { title: 'Colour studies', wordCount: 9000, picture: ['paperWaves', 1500, 600] },
  { title: 'Colour studies, second series', wordCount: 9000, picture: ['paperWaves', 240, 100] },
  {
    title: 'Donaudampfschifffahrtsgesellschaftskapitänsmütze',
    author: 'Karl-Heinz Übermut',
    language: 'de',
    wordCount: 40000,
  },
  {
    title:
      'A complete account of the proceedings of the committee for the improvement of footpaths, bridges and stiles in the lower valley, with an appendix on drainage and the correspondence relating to the disputed gate',
    author: 'The Honorary Secretary',
    category: 'Reports',
    wordCount: 50000,
  },
  { title: '春の庭', author: '山田花子', language: 'ja', wordCount: 60000, icon: { emoji: '🌸' } },
  { title: 'Записки о северном ветре', author: 'Лев Морозов', language: 'ru', wordCount: 45000 },
  { title: 'حديقة الليل', author: 'ليلى حداد', language: 'ar', wordCount: 38000 },
  {
    title: 'Research: how octopuses sleep',
    category: 'Research',
    wordCount: 7000,
    icon: { emoji: '🐙' },
  },
  {
    title: 'Research: moss as insulation',
    category: 'Research',
    wordCount: 19000,
    icon: { emoji: '🌿' },
    picture: ['plain', 1500, 600],
  },
];

const CLASSICS = [
  'Pride and Prejudice', 'Emma', 'Middlemarch', 'Great Expectations', 'Dracula', 'Frankenstein; Or, The Modern Prometheus',
  'Frankenstein', 'The Turn of the Screw', 'The Time Machine', 'The War of the Worlds', 'Moby-Dick', 'Treasure Island',
  'The Hound of the Baskervilles', 'The Moonstone', 'Alice’s Adventures in Wonderland', "Alice's Adventures in Wonderland",
  'The Secret Garden', 'Leaves of Grass', 'The Republic', 'Walden', 'On the Origin of Species', 'The Waste Land',
  'Don Quixote', 'Mrs. Dalloway', 'A Tale of Two Cities', 'Wuthering Heights', 'Jane Eyre', 'The Scarlet Letter', 'The Call of the Wild', 'Meditations', 'The Raven', 'The Wind in the Willows',
]; // prettier-ignore

const HISTORIES: Partial<ShelfBook>[] = [
  {
    title: 'The History of the Decline and Fall of the Roman Empire',
    author: 'Edward Gibbon',
    year: 1776,
    wordCount: 600000,
  },
  { title: 'The Life of Samuel Johnson', author: 'James Boswell', year: 1791, wordCount: 400000 },
  { title: 'The Peloponnesian War', author: 'Thucydides', year: 1874, wordCount: 210000 },
];

const painting = new URL('../../../assets/covers/age-of-innocence/painting.webp', import.meta.url)
  .href;

export async function demoBooks(): Promise<ShelfBook[]> {
  const notes = await Promise.all(
    NOTES.map(async ({ picture, ...note }, i): Promise<ShelfBook> => ({
      id: `note-${i}`,
      author: '',
      ...note,
      ...(picture && { coverUrl: await banner(...picture) }),
    })),
  );
  const classics = (library.books as ShelfBook[]).filter(({ title }) => CLASSICS.includes(title));
  // A portrait, by J. S. Sargent, on something that is not a novel; see CREDITS.md.
  const portrait: ShelfBook = {
    id: 'portrait',
    title: 'Sitting for a portrait',
    author: 'Clara Whitcombe',
    category: 'Lectures',
    wordCount: 17000,
    coverUrl: painting,
  };
  const histories = HISTORIES.map(
    (book, i) => ({ ...book, id: `history-${i}`, category: 'Antiquarian' }) as ShelfBook,
  );
  return [...classics, ...histories, ...notes.slice(0, 20), portrait, ...notes.slice(20)];
}
