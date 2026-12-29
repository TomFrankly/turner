import { expect, it } from 'vitest';
import { Comeback } from '../src/comeback.ts';

const MINUTE = 60_000;

function phone() {
  let kept: string | undefined;
  let time = 1_000_000;
  return {
    load: () =>
      new Comeback(
        {
          recall: () => kept && JSON.parse(kept),
          keep: (value) => (kept = JSON.stringify(value)),
        },
        () => time,
      ),
    wait: (ms: number) => (time += ms),
    spoil: (value: string) => (kept = value),
  };
}

it('begins at the shelves the first time', () => {
  const visit = phone().load();
  expect(visit.book).toBeUndefined();
  expect(visit.careful).toBe(false);
});

it('comes back to a book that was open when the page was ended', () => {
  const { load, wait } = phone();
  load().open = 'emma';
  wait(MINUTE);
  const visit = load();
  expect(visit.book).toBe('emma');
  expect(visit.careful).toBe(false);
});

it('comes back to a book that was open when the page was left', () => {
  const { load } = phone();
  const visit = load();
  visit.open = 'emma';
  visit.left = true;
  expect(load().book).toBe('emma');
});

it('comes back to the shelves once the book has been put away', () => {
  const { load } = phone();
  const visit = load();
  visit.open = 'emma';
  visit.open = undefined;
  expect(load().book).toBeUndefined();
});

it('is careful after two sudden ends, and leaves the book on the shelf after three', () => {
  const { load, wait } = phone();
  load().open = 'emma';
  wait(MINUTE);
  expect(load().careful).toBe(false);
  wait(MINUTE);
  const second = load();
  expect(second.careful).toBe(true);
  expect(second.book).toBe('emma');
  wait(MINUTE);
  const third = load();
  expect(third.careful).toBe(true);
  expect(third.book).toBeUndefined();
  third.left = true;
  wait(25 * 60 * MINUTE);
  expect(load().careful).toBe(false);
});

it('takes no notice of pages left in an orderly way, or ended out of sight', () => {
  const { load, wait } = phone();
  for (let i = 0; i < 5; i++) {
    const visit = load();
    visit.open = 'emma';
    visit.left = true;
    wait(1000);
    expect(visit.careful).toBe(false);
  }
  expect(load().book).toBe('emma');
});

it('counts a graphics card taken away', () => {
  const visit = phone().load();
  visit.interrupted();
  visit.interrupted();
  expect(visit.careful).toBe(true);
});

it('makes nothing of a record that it cannot read', () => {
  const { load, spoil } = phone();
  for (const value of ['7', '"emma"', '{"open":3,"ends":"x"}', '[]']) {
    spoil(value);
    expect(load().book).toBeUndefined();
  }
});

it('knows where in the furniture the reader was, and forgets it when told of nothing', () => {
  const { load } = phone();
  const place = { level: 'folder', drawerId: 'garden', folderId: 'garden/a' };
  load().at = place;
  expect(load().place).toEqual(place);
  const visit = load();
  visit.at = undefined;
  expect(load().place).toBeUndefined();
});
