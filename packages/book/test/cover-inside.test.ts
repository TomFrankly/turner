import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BookObject } from '../src/book-object.ts';
import { Rig } from './feel.ts';

/**
 * Plays frames and checks in each that a stack is drawn exactly where leaves rest, and that the pages of a
 * stack or of a leaf in the air are never lost in between.
 */
function watch(book: BookObject, seconds: number): { bareLeft: number; bareRight: number } {
  const seen = { bareLeft: 0, bareRight: 0 };
  const { leafCount } = book.dimensions;
  for (let left = Math.round(seconds * 60); left > 0; left--) {
    book.update(1 / 60);
    const { restingLeft, restingRight } = book.model.ledger;
    expect(book.leftBlock.visible).toBe(restingLeft > 0);
    expect(book.rightBlock.visible).toBe(restingRight < leafCount);
    const drawn = book['leaves'].filter((leaf) => leaf.flight && leaf.mesh.visible).length;
    const blocks = book['blocks'].filter((block) => block.visible).length;
    if (book.model.ledger.flights.length > 0) expect(drawn + blocks).toBeGreaterThan(0);
    if (!book.leftBlock.visible) seen.bareLeft++;
    if (!book.rightBlock.visible) seen.bareRight++;
  }
  return seen;
}

describe.each([
  ['a bound book', undefined, 188],
  ['a notebook of 1', 1, 1],
  ['a notebook of 2', 2, 2],
  ['a notebook of 3', 3, 3],
  ['a notebook of 40', 40, 40],
])('the inside of the covers of %s', (_, notebook, leafCount) => {
  const open = (leavesTurned: number) =>
    new Rig({ display: 60, mouse: 120, leavesTurned, notebook }).book;

  it('stays in sight until the first leaf has landed on it, and at once when it leaves', () => {
    const book = open(0);
    book.next();
    expect(watch(book, 0.3).bareLeft).toBe(18);
    watch(book, 4);
    expect(book.leftBlock.visible).toBe(true);
    book.previous();
    expect(watch(book, 0.1).bareLeft).toBe(6);
    watch(book, 4);
  });

  it('does the same at the back', () => {
    const book = open(leafCount);
    book.previous();
    expect(watch(book, 0.3).bareRight).toBe(18);
    watch(book, 4);
    expect(book.rightBlock.visible).toBe(true);
    book.next();
    expect(watch(book, 0.1).bareRight).toBe(6);
    watch(book, 4);
  });

  it('keeps to it when turns follow each other, turn back or go all the way', () => {
    const book = open(0);
    for (const turn of ['next', 'next', 'previous', 'previous', 'next'] as const) {
      book[turn]();
      watch(book, 0.12);
    }
    watch(book, 4);
    book.goToPage(leafCount * 2 - 1);
    watch(book, 5);
    expect(book.rightBlock.visible).toBe(false);
    book.goToPage(0);
    watch(book, 5);
    expect(book.leftBlock.visible).toBe(false);
  });

  it('keeps to it when a leaf is held and let go half way', () => {
    const book = open(0);
    const leaf = book.grabLeaf('right', 0.95, 0.5)!;
    for (const x of [8, 3, -3, 5]) {
      leaf.sheet.dragTo(x, 9, 0);
      watch(book, 0.2);
    }
    book.releaseLeaf(leaf);
    watch(book, 4);
  });
});

it('lets a pointer catch the first leaf in the air by the side it goes to', () => {
  const rig = new Rig({ display: 60, mouse: 120, leavesTurned: 0, notebook: 40 });
  const { book } = rig;
  book.next();
  for (let i = 0; i < 12; i++) book.update(1 / 60);
  const { flight } = rig.leaf!;
  expect(book.leftBlock.visible).toBe(false);
  rig['send']('pointerdown', rig['pixel'](new Vector3(-12, 0.3, 6), 0), 0);
  expect(rig.leaf!.held).toBe(true);
  expect(rig.leaf!.flight).toBe(flight);
});

it('keeps the corner of the last leaf lifted for as long as the pointer is over it', () => {
  const rig = new Rig({ display: 60, mouse: 120, leavesTurned: 39, notebook: 40 });
  const corner = rig['pixel'](new Vector3(13.5, 0.7, 9.8), 0);
  const { interaction } = rig;
  for (let i = 0; i < 40; i++) {
    interaction['element'].dispatchEvent(
      Object.assign(new Event('pointermove'), {
        clientX: corner.x + (i % 2),
        clientY: corner.y,
        buttons: 0,
        pointerType: 'mouse',
      }),
    );
    rig.book.update(1 / 60);
    expect(rig.leaf?.peeking).toBe(true);
    expect(rig.book.rightBlock.visible).toBe(false);
  }
});
