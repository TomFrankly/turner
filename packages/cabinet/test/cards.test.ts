import { describe, expect, it } from 'vitest';
import { setTitle } from '../src/cards.ts';

/** Every letter half an em wide. */
const measure = (text: string) => text.length * 0.5;
const box = { width: 300, height: 80 };

describe('setTitle', () => {
  it('sets a short title in one line', () => {
    expect(setTitle('Garden', box, measure).lines).toEqual(['Garden']);
  });

  it('breaks a longer one where both lines are about as long', () => {
    expect(setTitle('House and garden repairs', box, measure).lines).toHaveLength(2);
  });

  it('shortens what would be too small to read, and always keeps within the card', () => {
    for (const text of ['x'.repeat(200), 'Minutes of the meeting '.repeat(8), 'Brief']) {
      const { lines, size } = setTitle(text, box, measure);
      for (const line of lines) expect(measure(line) * size).toBeLessThanOrEqual(box.width + 0.01);
      expect(size).toBeGreaterThan(box.height * 0.2);
    }
  });
});
