import type { DrawerPlan } from '@turner/library';
import { describe, expect, it } from 'vitest';
import { planCabinets } from '../src/layout.ts';
import { Seats } from '../src/seats.ts';

const viewport = { width: 1200, height: 700 };
const drawer = (id: string, title = id): DrawerPlan => ({ id, title, count: 0, folders: [] });
const planFor = (drawers: DrawerPlan[]) => planCabinets(drawers.length, viewport, 1);
const five = ['a', 'b', 'c', 'd', 'e'].map((id) => drawer(id));

/** Where every drawer stands. */
function sit(seats: Seats, drawers: DrawerPlan[], blank = 0): Record<string, string> {
  const plan = planFor(drawers);
  const order = seats.assign(drawers, plan, blank);
  const { slots } = seats.arrange(plan);
  return Object.fromEntries(
    order.map(({ id }, i) => [id, `${slots[i]!.cabinet}/${slots[i]!.row}`]),
  );
}

describe('seats of drawers', () => {
  it('fills cabinets in order and leaves a blank one', () => {
    const seats = new Seats();
    const plan = planFor(five);
    expect(seats.assign(five, plan, 0).map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    const { slots, blanks } = seats.arrange(plan);
    expect(slots).toEqual(plan.slots);
    expect(blanks.length).toBeGreaterThan(0);
  });

  it('has nobody move when drawers come, go or are sorted anew', () => {
    const seats = new Seats();
    const before = sit(seats, five);
    const after = sit(seats, [
      drawer('d'),
      drawer('b', 'Another name'),
      drawer('new'),
      drawer('a'),
      drawer('c'),
    ]);
    for (const id of ['a', 'b', 'c', 'd']) expect(after[id]).toBe(before[id]);
    expect(new Set(Object.values(after)).size).toBe(5);
  });

  it('gives a new drawer the blank one that was written on', () => {
    const seats = new Seats();
    seats.assign(five, planFor(five), 0);
    const { blanks } = seats.arrange(planFor(five));
    const last = blanks.length - 1;
    const after = sit(seats, [drawer('new'), ...five], last);
    if (planFor([...five, five[0]!]).rows === planFor(five).rows)
      expect(after.new).toBe(`${blanks[last]!.cabinet}/${blanks[last]!.row}`);
  });

  it('leaves a drawer where it is when its source gives it another id', () => {
    const seats = new Seats();
    sit(seats, five);
    const before = sit(seats, [...five, drawer('for now', 'Fish')]);
    const after = sit(seats, [drawer('for good', 'Fish'), ...five]);
    expect(after['for good']).toBe(before['for now']);
    expect(seats.heirs.get('for now')).toBe('for good');
  });
});
