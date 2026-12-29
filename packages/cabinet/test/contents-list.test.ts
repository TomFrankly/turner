import { describe, expect, it } from 'vitest';
import { type Entry, writeDates, writeList } from '../src/contents-list.ts';

const entry = (title: string, date = ''): Entry => ({ id: title, title, date });
const measure = (text: string) => [...text].length;

describe('writeList', () => {
  it('has a line for each note, in order', () => {
    const rows = writeList([entry('Apples', '3 Jan'), entry('Bread')], 20, measure);
    expect(rows).toEqual([
      { entry: 0, text: 'Apples', indent: 0, date: '3 Jan' },
      { entry: 1, text: 'Bread', indent: 0, date: '' },
    ]);
  });

  it('gives titles the room of dates that are not there', () => {
    const title = 'Eighteen letters..';
    expect(writeList([entry(title)], 18, measure)).toHaveLength(1);
    expect(writeList([entry(title, '3 Jan')], 18, measure)).toHaveLength(2);
    // Others may have one.
    expect(writeList([entry(title), entry('Jam', '3 Jan')], 18, measure)[0]!.text).toBe(title);
  });

  it('goes on in a second line, and no further', () => {
    const title = 'Mending the roof of the old barn before the first frost comes over the hills';
    const rows = writeList([entry(title, '3 Jan')], 30, measure);
    expect(rows.map(({ text }) => text)).toEqual([
      'Mending the roof of the',
      'old barn before the first fr…',
    ]);
    for (const { text, indent } of rows) expect(measure(text) + indent).toBeLessThanOrEqual(30.7);
  });

  it('breaks titles that have no spaces', () => {
    const rows = writeList([entry('春天花园里的种子和秋天的苹果树')], 10, measure);
    expect(rows).toHaveLength(2);
    expect(rows.map(({ text }) => text).join('')).toBe('春天花园里的种子和秋天的苹果树');
  });

  it('cuts one word that is wider than the page', () => {
    expect(writeList([entry('Donaudampfschifffahrt')], 10, measure)[0]!.text).toBe('Donaudamp…');
  });
});

describe('writeDates', () => {
  it('says the day where the year is the same for all', () => {
    expect(writeDates(['2024-01-03', undefined, '2024-11-20'], 'en-GB')).toEqual([
      '3 Jan',
      '',
      '20 Nov',
    ]);
  });
  it('says the year where it is not', () => {
    expect(writeDates(['2023-01-03', '2024-11-20', 'soon'], 'en-GB')).toEqual([
      'Jan 2023',
      'Nov 2024',
      '',
    ]);
  });
});
