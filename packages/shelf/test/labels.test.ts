import { describe, expect, it } from 'vitest';
import { inscription } from '../src/labels.ts';

// Letters 0.75 em wide on a card five times as wide as it is high.
const fitting = (words: string) => 5 / (0.75 * words.length);

describe('inscription', () => {
  it('sets a short label in one line', () => {
    expect(inscription('A–F', fitting)).toEqual({ lines: ['A–F'], size: 0.86 });
  });

  it('breaks a long one between its names, without the dot', () => {
    const { lines, size } = inscription('ADVENTURE · FICTION', fitting);
    expect(lines).toEqual(['ADVENTURE', 'FICTION']);
    expect(size).toBeGreaterThan(1.4 * fitting('ADVENTURE · FICTION'));
    expect(inscription('GARDEN – WORKSHOPS', fitting).lines).toEqual(['GARDEN –', 'WORKSHOPS']);
  });

  it('shortens what would be too small to read', () => {
    const { lines, size } = inscription('CORRESPONDENCE AND MISCELLANEOUS ADMINISTRATION', fitting);
    expect(lines).toHaveLength(2);
    expect(lines.join()).toContain('…');
    expect(size).toBeGreaterThanOrEqual(0.38);
    expect(inscription('DONAUDAMPFSCHIFFFAHRT', fitting).lines[0]).toMatch(/^DONAU.*…$/);
  });
});
