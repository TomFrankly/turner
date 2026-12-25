import { describe, expect, it } from 'vitest';
import { LeafLedger, nextHandful, spreadOfPage } from '../src/leaf-ledger.ts';

describe('spreadOfPage', () => {
  it('puts even pages on the right and odd ones on the left of the same spread', () => {
    expect(spreadOfPage(0, 100)).toBe(0);
    expect(spreadOfPage(1, 100)).toBe(1);
    expect(spreadOfPage(2, 100)).toBe(1);
    expect(spreadOfPage(199, 100)).toBe(100);
  });
  it('stays within the book', () => {
    expect(spreadOfPage(-3, 10)).toBe(0);
    expect(spreadOfPage(500, 10)).toBe(10);
  });
});

describe('LeafLedger', () => {
  it('stops at both covers', () => {
    const ledger = new LeafLedger(1);
    expect(ledger.launch('right')).toBeUndefined();
    ledger.land(ledger.launch('left')!);
    expect(ledger.spread).toBe(1);
    expect(ledger.launch('left')).toBeUndefined();
  });

  it('waits for the sheets beneath before a sheet joins its stack', () => {
    const ledger = new LeafLedger(10, 4);
    const first = ledger.launch('left')!;
    const second = ledger.launch('left')!;
    const settled: number[] = [];
    ledger.land(second, (f) => settled.push(f.first));
    expect(settled).toEqual([]);
    expect(ledger.restingLeft).toBe(4);
    ledger.land(first, (f) => settled.push(f.first));
    expect(settled).toEqual([4, 5]);
    expect(ledger.restingLeft).toBe(6);
    expect(ledger.restingRight).toBe(6);
  });

  it('sends the last sheet back before taking another off the stack', () => {
    const ledger = new LeafLedger(10, 4);
    ledger.launch('left');
    const second = ledger.launch('left')!;
    expect(ledger.launch('right')).toBe(second);
    expect(ledger.spread).toBe(5);
    ledger.land(second);
    expect(ledger.restingRight).toBe(5);
  });

  it('takes along sheets that are in the way', () => {
    const ledger = new LeafLedger(10, 4);
    const sheets = [ledger.launch('left')!, ledger.launch('left')!, ledger.launch('left')!];
    ledger.redirect(sheets[0]!, 'right');
    expect(sheets.map((s) => s.side)).toEqual(['right', 'right', 'right']);
    expect(ledger.spread).toBe(4);
    ledger.redirect(sheets[1]!, 'left');
    expect(sheets.map((s) => s.side)).toEqual(['left', 'left', 'right']);
    expect(ledger.spread).toBe(6);
  });

  it('accounts for every leaf through a random sequence of turns', () => {
    const ledger = new LeafLedger(60, 30);
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 4000; i++) {
      const flight = ledger.flights[random(Math.max(1, ledger.flights.length))];
      if (random(3) === 0) ledger.launch(random(2) ? 'left' : 'right', 1 + random(9));
      else if (flight && random(4) === 0) ledger.redirect(flight, random(2) ? 'left' : 'right');
      else if (flight && random(3) === 0 && flight.last > flight.first)
        ledger.split(flight, random(2) ? 'left' : 'right', 1 + random(flight.last - flight.first));
      else if (flight) ledger.land(flight);

      let next = ledger.restingLeft;
      for (const f of ledger.flights) {
        expect(f.first).toBe(next);
        next = f.last + 1;
      }
      expect(next).toBe(ledger.restingRight);
      const sides = ledger.flights.map((f) => f.side).join();
      expect(sides).not.toContain('right,left');
    }
  });
});

it('takes a few leaves one by one, and more in one block with some loose ones after it', () => {
  for (const distance of [1, 2, 6, 7, 11, 50, 188, 600]) {
    const handfuls: number[] = [];
    for (let left = distance; left > 0; left -= handfuls.at(-1)!) handfuls.push(nextHandful(left));
    expect(handfuls.reduce((a, b) => a + b)).toBe(distance);
    expect(handfuls.length).toBeLessThan(7);
    expect(handfuls.slice(1).every((leaves) => leaves === 1)).toBe(true);
    expect(handfuls[0]! > 1).toBe(distance > 6);
  }
});

it('parts a block in the air without losing a leaf', () => {
  const ledger = new LeafLedger(60, 10);
  const block = ledger.launch('left', 30)!;
  const part = ledger.split(block, 'right', 12);
  expect([block.first, block.last, part.first, part.last]).toEqual([10, 27, 28, 39]);
  ledger.redirect(part, 'right');
  expect(ledger.spread).toBe(28);
  ledger.land(part);
  ledger.land(block);
  expect([ledger.restingLeft, ledger.restingRight]).toEqual([28, 28]);
});
