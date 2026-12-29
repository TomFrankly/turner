import { describe, expect, it } from 'vitest';
import {
  dateMention,
  dateRows,
  type Known,
  loadNaturalDates,
  noteRows,
} from '../src/engine/mention.ts';

/** A Tuesday. */
const now = new Date(2026, 1, 24, 16, 5);

describe('dates to mention', () => {
  it('are those of the days they are written on', () => {
    expect(dateRows('', now).map(({ label, start }) => [label, start])).toEqual([
      ['Today', '2026-02-24'],
      ['Now', '2026-02-24T16:05'],
      ['Tomorrow', '2026-02-25'],
      ['Yesterday', '2026-02-23'],
    ]);
    expect(dateRows('tom', now).map(({ label }) => label)).toEqual(['Tomorrow']);
    expect(dateRows('gardener', now)).toEqual([]);
  });

  it('can be typed', async () => {
    expect(dateRows('2027-01-31', now)[0]?.start).toBe('2027-01-31');
    await loadNaturalDates();
    expect(dateRows('next friday', now)[0]?.start).toMatch(/^2026-\d\d-\d\d$/);
    expect(dateRows('mar 3 at 9:30', now)[0]?.start).toBe('2026-03-03T09:30');
  });

  it('are worded in the language of the book', () => {
    expect(dateMention('2026-02-24', 'en')).toEqual({
      text: 'February 24, 2026',
      mention: { type: 'date', start: '2026-02-24' },
    });
    expect(dateMention('2026-02-24', 'de').text).toBe('24. Februar 2026');
    expect(dateMention('2026-02-24', 'no such language').text).toBe('February 24, 2026');
  });

  it('say whose clocks a time is of', () => {
    const { text, mention } = dateMention('2026-02-24T16:30', 'en');
    expect(text).toMatch(/2026.*4:30 PM$/);
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    expect(mention).toEqual({ type: 'date', start: '2026-02-24T16:30', timeZone });
  });
});

it('notes are found by the beginnings of their words', () => {
  const notes: Known[] = [
    'Seed order',
    'The orchard',
    'Order of beds',
    'Épices',
    ' ',
    'Border',
  ].map((title, i) => ({ id: `n${i}`, title }));
  const found = (query: string) => noteRows(notes, query).map(({ title }) => title);
  expect(found('or')).toEqual(['Order of beds', 'Seed order', 'The orchard']);
  expect(found('order of')).toEqual(['Order of beds']);
  expect(found('epi')).toEqual(['Épices']);
  expect(found('')).toHaveLength(5);
  expect(found('x')).toEqual([]);
});
