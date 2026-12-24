import type { ShelfBook } from '@turner/core';
import { between, chance } from './hash.ts';

const words = (text: string): string[] => text.split(' ');

const GIVEN = words(
  'Ada Agnes Albert Beatrix Clara Conrad Dora Edmund Elspeth Felix Flora Gideon Harriet Hugo Ida Ivor Jasper Leonora Magnus Mabel Nora Oswin Petra Quentin Rosalind Silas Theodora Ursula Victor Winifred',
);
const SURNAME_START = words(
  'Ash Black Cald Dar Ever Fair Grim Hart Inger Kes Lang Mar Nor Oak Pem Quill Rav Stan Thorn Under Vane Whit Yar',
);
const SURNAME_END = words(
  'bourne by croft den field ford ham ley low more ridge ton well wick wood',
);
const PLACE = words(
  'Harbour Garden Orchard Lighthouse Mill Island Valley Station Library Marsh Bridge Tower Cloister Moor',
);
const QUALITY = words(
  'Silent Winter Distant Hidden Last Crooked Golden Forgotten Northern Lesser Salt Painted Second Wandering',
);
const SUBJECT = words(
  'Tides Clocks Maps Bees Glass Rivers Letters Stars Bells Moths Engines Weather',
);

const CATEGORIES: { name: string; share: number; words: [number, number] }[] = [
  { name: 'Fiction', share: 0.42, words: [45_000, 220_000] },
  { name: 'History', share: 0.14, words: [70_000, 260_000] },
  { name: 'Poetry', share: 0.08, words: [12_000, 50_000] },
  { name: 'Science', share: 0.1, words: [60_000, 200_000] },
  { name: 'Philosophy', share: 0.07, words: [35_000, 180_000] },
  { name: 'Children', share: 0.09, words: [8_000, 60_000] },
  { name: 'Travel', share: 0.06, words: [50_000, 140_000] },
  { name: 'Art', share: 0.04, words: [30_000, 100_000] },
];

/**
 * An invented collection of any size, for demonstrations and tests. The first n books are the same however
 * many are asked for.
 */
export function syntheticLibrary(count: number, seed = 'synthetic'): ShelfBook[] {
  return Array.from({ length: count }, (_, i) => {
    const key = `${seed}/${i}`;
    // The power favours the first authors, so that a few of them have written a great deal.
    const writer = `${seed}/author/${Math.floor(chance(`${key}#author`) ** 1.4 * (40 + i / 4))}`;
    const pick = (list: string[], what: string, from = key) =>
      list[Math.floor(chance(`${from}#${what}`) * list.length)]!;

    let share = chance(`${key}#category`);
    const category = CATEGORIES.find((c) => (share -= c.share) < 0) ?? CATEGORIES[0]!;
    const shape = Math.floor(chance(`${key}#shape`) * 4);
    const [quality, place, subject] = [
      pick(QUALITY, 'quality'),
      pick(PLACE, 'place'),
      pick(SUBJECT, 'subject'),
    ];
    const title = [
      `The ${quality} ${place}`,
      `A ${category.name === 'Poetry' ? 'Garland' : 'Book'} of ${subject}`,
      `${subject} of the ${place}`,
      `${quality} ${subject}`,
    ][shape]!;
    // Lengths cluster toward the short end of their range.
    const [low, high] = category.words;
    return {
      id: `${seed}-${i}`,
      title,
      author: `${pick(GIVEN, 'given', writer)} ${pick(SURNAME_START, 'start', writer)}${pick(SURNAME_END, 'end', writer)}`,
      year: Math.round(between(`${key}#year`, 1780, 1935)),
      language: 'en',
      wordCount: Math.round((low + (high - low) * chance(`${key}#words`) ** 1.6) / 100) * 100,
      category: category.name,
    };
  });
}
