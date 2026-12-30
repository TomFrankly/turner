import { searchNames } from '@parasolui/ui';
import { expect, it } from 'vitest';
import { EMOJI, isSameEmoji } from '../src/ui/emoji-list.ts';
import { beside } from '../src/ui/popup.ts';

const all = EMOJI.flatMap(({ emoji }) => emoji);
const find = (query: string) => searchNames(all, query).map(({ emoji }) => emoji);

it('has every emoji once, with a name', () => {
  expect(all.length).toBeGreaterThan(1800);
  expect(new Set(all.map(({ emoji }) => emoji)).size).toBe(all.length);
  expect(all.every(({ name, label }) => name && label)).toBe(true);
  expect(EMOJI[0]).toMatchObject({ label: 'Smileys & Emotion' });
});

it('finds them by name, by other words, and in spite of a slip', () => {
  expect(find('seedling')[0]).toBe('🌱');
  expect(find('pinata')).toContain('🪅');
  expect(find('flag norway')).toContain('🇳🇴');
  expect(find('hosue')).toContain('🏠');
  expect(find('qqqqqqqq')).toEqual([]);
});

it('knows one kept without the character for its colours', () => {
  expect(isSameEmoji('👁', '👁\uFE0F')).toBe(true);
  expect(isSameEmoji('🌱', '🥕')).toBe(false);
});

it('stands below what it is about, else above, else beside it, in the window', () => {
  const room = { left: 0, top: 0, width: 400, height: 400 };
  const size = { width: 100, height: 150 };
  const at = (left: number, top: number) =>
    beside(size, { left, top, width: 20, height: 20 }, room);
  expect(at(50, 50)).toEqual({ left: 50, top: 78 });
  expect(at(50, 350)).toEqual({ left: 50, top: 192 });
  expect(at(390, 50)).toEqual({ left: 300, top: 78 });
  const low = { ...room, height: 200 };
  expect(beside(size, { left: 50, top: 90, width: 20, height: 20 }, low)).toEqual({
    left: 78,
    top: 50,
  });
  expect(beside(size, { left: 350, top: 90, width: 20, height: 20 }, low)).toEqual({
    left: 242,
    top: 50,
  });
});
