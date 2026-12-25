import { describe, expect, it } from 'vitest';
import type { BookObject } from '../src/book-object.ts';
import { play, type Play } from './jumps.ts';

const to = (spread: number) => (book: BookObject, _: number, frame: number) => {
  if (frame === 0) book.goToPage(spread * 2);
};

/** Goes to each spread at its time, s. */
const course = (...stops: [number, number][]) => {
  const ahead = [...stops];
  return (book: BookObject, time: number) => {
    while (ahead[0] && time >= ahead[0][0]) book.goToPage(ahead.shift()![1] * 2);
  };
};

function expectSound({ records, book }: Play, spread: number, crossing = 0.25): void {
  expect(book.state).toMatchObject({ settled: true, spread });
  expect(book.model.ledger.spread).toBe(spread);
  for (const { leaves, thickness } of records) {
    expect(leaves).toBeCloseTo(1, 6);
    for (const share of thickness) expect(Math.abs(share - 1)).toBeLessThan(0.3);
  }
  const worst = records.reduce((a, b) => (b.crossing > a.crossing ? b : a));
  expect(worst.crossing, `${worst.where} at ${worst.time.toFixed(2)} s`).toBeLessThan(crossing);
  // From one frame to the next, blocks change their speed by no more than a hand could, cm/s.
  for (let i = 1; i < records.length; i++) {
    for (const [last, speed] of records[i]!.speeds) {
      const before = records[i - 1]!.speeds.get(last);
      if (before !== undefined) expect(Math.abs(speed - before)).toBeLessThan(12);
    }
  }
}

const lastTouch = ({ contacts }: Play) => contacts.at(-1)!.time;

describe('a jump', () => {
  it.each([
    [94, 96, 0.5, 0.9],
    [94, 88, 0.8, 1.2],
    [94, 101, 1.1, 1.6],
    [94, 154, 1.2, 1.6],
    [2, 188, 1.3, 1.6],
    [188, 0, 1.3, 1.6],
  ])('from spread %i to %i takes between %f and %f s, how ever far', (from, goal, least, most) => {
    const played = play(from, 6, to(goal));
    expectSound(played, goal);
    expect(lastTouch(played)).toBeGreaterThan(least);
    expect(lastTouch(played)).toBeLessThan(most);
  });

  it('begins, lands and ends once, about when it said it would', () => {
    const played = play(20, 6, to(120));
    const [begin, land, end] = played.events;
    expect(played.events.map(({ jump }) => jump.phase)).toEqual(['begin', 'land', 'end']);
    expect(begin!.jump).toMatchObject({
      leaves: 100,
      block: 97,
      sheets: 4,
      from: 'right',
      to: 'left',
    });
    expect(Math.abs(land!.time - begin!.time - begin!.jump.landing)).toBeLessThan(0.1);
    expect(Math.abs(end!.time - begin!.time - begin!.jump.duration)).toBeLessThan(0.15);
    expect(played.contacts.map(({ contact }) => contact.leaves)).toEqual([97, 1, 1, 1]);
    for (const { contact } of played.contacts) expect(contact.jump).toBe(begin!.jump.id);
  });

  it('is not made of a single turn', () => {
    expect(play(94, 4, to(95)).events).toEqual([]);
  });

  it.each([
    ['reversed early', 20, 30, course([0, 160], [0.5, 30])],
    ['reversed late', 20, 10, course([0, 160], [0.85, 10])],
    ['stopped short', 20, 60, course([0, 160], [0.4, 60])],
    ['sent further', 20, 170, course([0, 80], [0.5, 170])],
    [
      'sent back and forth',
      90,
      120,
      course([0, 160], [0.3, 20], [0.6, 150], [0.9, 40], [1.2, 120]),
    ],
    [
      'drawn along',
      10,
      162,
      course(...Array.from({ length: 20 }, (_, i): [number, number] => [i * 0.06, 10 + i * 8])),
    ],
  ])('can be %s', (_, from, goal, act) => {
    const played = play(from, 8, act);
    expectSound(played, goal, 0.45);
    const phases = played.events.map(({ jump }) => jump.phase);
    // Each is brought to an end before the next.
    expect(phases.filter((p) => p === 'begin').length).toBe(
      phases.filter((p) => p === 'end' || p === 'cancel').length,
    );
    expect(phases.at(-1)).toBe('end');
  });

  it('can be skipped, by readers who ask for less motion', () => {
    const played = play(
      20,
      1,
      (book, _, frame) => {
        if (frame === 0) book.goToPage(300);
        if (frame === 20) book.goToPage(40);
        if (frame === 30) book.skip();
        if (frame === 40) book.goToPage(240);
        if (frame >= 40) book.skip();
      },
      0.9,
    );
    expectSound(played, 120);
    const phases = played.events.map(({ jump }) => jump.phase);
    expect(phases).toEqual(['begin', 'cancel', 'begin', 'cancel']);
  });

  it('holds together through any sequence of commands', () => {
    let seed = 7919;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const act = (book: BookObject, time: number) => {
      if (time > 8 || random(45) > 0) return;
      const command = random(4);
      if (command === 0) book.next();
      else if (command === 1) book.previous();
      else book.goToPage(random(376));
    };
    const { records, book } = play(94, 20, act, 8);
    expect(book.state.settled).toBe(true);
    expect(book.model.ledger.spread).toBe(book.state.spread);
    for (const { leaves, crossing, speeds } of records) {
      expect(leaves).toBeCloseTo(1, 6);
      expect(crossing).toBeLessThan(0.6);
      // Nothing is put anywhere from one frame to the next.
      for (const speed of speeds.values()) expect(speed).toBeLessThan(100);
    }
  }, 30_000);
});
