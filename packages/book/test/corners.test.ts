import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Rig } from './feel.ts';

const open = (notebook?: number) =>
  new Rig({
    display: 60,
    mouse: 120,
    ...(notebook && { notebook, leavesTurned: notebook / 2 }),
  });

/** A point next to a corner of the open pages, `aside` cm outward from it each way, on the desk's side of the page. */
function beside({ book }: Rig, side: 'left' | 'right', foot: boolean, aside: number): Vector3 {
  const { leftPage, rightPage } = book.state;
  const [page, x, out] = side === 'left' ? [leftPage, 0, -1] : [rightPage, 1, 1];
  const at = book.local.worldToLocal(book.placeOnPage(page!, x, foot ? 1 : 0, new Vector3())!);
  return at.add(new Vector3(out * aside, 0, (foot ? 1 : -1) * aside));
}

describe.each([
  ['a bound book', undefined],
  ['a notebook', 40],
])('the corners of the pages of %s', (_, notebook) => {
  const corners = [
    ['left', false],
    ['left', true],
    ['right', false],
    ['right', true],
  ] as const;

  const places = corners.flatMap((corner) =>
    [-0.5, 0.05, 0.4, 0.8].map((aside) => [...corner, aside] as const),
  );
  it.each(places)('are taken from on and beside them: %s, foot %s, %s cm', (side, foot, aside) => {
    const rig = open(notebook);
    const { book } = rig;
    const at = beside(rig, side, foot, aside);
    const { x, y } = rig['pixel'](at, 0);
    expect(rig.interaction.distanceAt(x, y)).not.toBeNull();
    const { spread } = book.state;
    const shut = book.model.cover.value;
    rig.play({
      duration: 3,
      path: (time) =>
        time > 0.6
          ? null
          : { x: at.x * (1 - 2 * Math.min(1, time / 0.5)), y: at.y + 6 * time, z: at.z },
    });
    expect(book.state.spread - spread).toBe(side === 'left' ? -1 : 1);
    expect(book.model.cover.value).toBeCloseTo(shut);
  });

  it.each(corners)('do not reach far onto the desk: %s, foot %s', (side, foot) => {
    const rig = open(notebook);
    const { x, y } = rig['pixel'](beside(rig, side, foot, 2), 0);
    expect(rig.interaction.distanceAt(x, y)).toBeNull();
    expect(rig.interaction.isAtCorner(x, y)).toBe(false);
  });
});

it('shows its cursor again after something else has set another, and lets go of a lifted corner', () => {
  const rig = open(40);
  const element = rig['element'] as unknown as { style: { cursor: string } };
  const hover = () => rig.interaction['hover'](pointer);
  const { x, y } = rig['pixel'](beside(rig, 'left', false, 0.5), 0);
  const pointer = { clientX: x, clientY: y };
  hover();
  expect(element.style.cursor).toBe('grab');
  expect(rig.leaf?.peeking).toBe(true);
  rig.interaction.leave();
  expect(rig.leaf?.peeking).not.toBe(true);
  element.style.cursor = 'pointer';
  hover();
  expect(element.style.cursor).toBe('grab');
});

it('leaves a page alone that is dragged from a link with another use for that, but not beside it', () => {
  const rig = open(40);
  let isLink = true;
  Object.assign(rig.interaction['options'], {
    links: { has: () => isLink, follow() {}, holds: () => true },
  });
  const { spread } = rig.book.state;
  const at = beside(rig, 'right', false, -4);
  const drag = () =>
    rig.play({
      duration: 3,
      path: (time) =>
        time > 0.6
          ? null
          : { x: at.x * (1 - 2 * Math.min(1, time / 0.5)), y: at.y + 6 * time, z: at.z },
    });
  drag();
  expect(rig.book.state.spread).toBe(spread);
  isLink = false;
  drag();
  expect(rig.book.state.spread).toBe(spread + 1);
});

describe.each(['left', 'right'] as const)('a press on the %s page that does not move', (side) => {
  const turned = (x: number, y: number, time: number): number => {
    const rig = open(40);
    const { book } = rig;
    const { spread, leftPage, rightPage } = book.state;
    const page = side === 'left' ? leftPage! : rightPage!;
    const across = side === 'left' ? 1 - x : x;
    const at = book.local.worldToLocal(book.placeOnPage(page, across, y, new Vector3())!);
    rig.play({ duration: 3, path: (now) => (now > time ? null : at) });
    return book.state.spread - spread;
  };
  const over = side === 'left' ? -1 : 1;

  it.each([0.05, 0.6])('turns it at the edge, after %s s', (time) => {
    for (const y of [0.03, 0.5]) expect(turned(0.96, y, time)).toBe(over);
  });

  it('turns it elsewhere only if it is short', () => {
    expect(turned(0.6, 0.5, 0.1)).toBe(over);
    expect(turned(0.6, 0.5, 0.6)).toBe(0);
  });
});
