import type { Block, Book } from '@turner/core';
import { describe, expect, it } from 'vitest';
import { createTypesetter } from '../src/index.ts';
import { loadBundledFont } from '../src/node.ts';
import { paginate, type FlowBlock } from '../src/paginate.ts';
import { finish, type Steps } from '../src/steps.ts';

/** A small repeatable source of whole numbers below `n`. */
function dice(seed: number): (n: number) => number {
  return (n) => (seed = (seed * 48271) % 2147483647) % n;
}

function stepsOf<T>(work: Steps<T>, limit = Infinity): { steps: number; value: T } {
  for (let steps = 1; steps <= limit; steps++) {
    const { done, value } = work.next();
    if (done) return { steps, value };
  }
  throw new Error(`Not finished after ${limit} steps`);
}

const text = (lines: number[], more: Partial<FlowBlock> = {}): FlowBlock => ({
  kind: 'text',
  options: lines.map((n) => ({ lines: n, cost: 0 })),
  minHead: 2,
  minTail: 2,
  ...more,
});

/** The least cost, by trying every way to break each block from every place where it can begin. */
function leastCost(blocks: FlowBlock[], full: number): number {
  const depths = [
    [full, 0],
    [full - 1, 5000],
    [full + 1, 7000],
    [full - 2, 6e4],
  ] as const;
  type Place = { used: number; verso: boolean; depth: number; cost: number };
  let places = new Map<string, Place>();
  const arrive = (into: Map<string, Place>, place: Place): void => {
    const key = `${place.used} ${place.verso} ${place.depth}`;
    if (place.cost < (into.get(key)?.cost ?? Infinity)) into.set(key, place);
  };
  for (const [depth, cost] of depths) {
    if (depth <= full) arrive(places, { used: 0, verso: false, depth, cost });
  }
  blocks.forEach((block, b) => {
    const next = new Map<string, Place>();
    const held = b > 0 && blocks[b - 1]!.keepWithNext ? 6e5 : 0;
    const go = (option: number, placed: number, { used, verso, depth, cost }: Place): void => {
      const rest = block.options[option]!.lines - placed;
      const room = depth - used;
      if (rest <= room) {
        arrive(next, { used: used + rest, verso, depth, cost });
        if (placed > 0 || used === 0) return;
      }
      const fits = [room, room - 1, room - 2].filter((fit) => fit > 0 && fit < rest);
      if (placed === 0 && used > 0) fits.push(0);
      for (const fit of fits) {
        let penalty = (room - fit) * 5e5;
        if (placed + fit === 0) penalty += held;
        else {
          if (placed === 0 && fit < block.minHead) penalty += 4e5;
          if (rest - fit < block.minTail) penalty += 4e5;
          if (block.endsInHyphen?.(option, placed + fit - 1)) penalty += verso ? 5e3 : 1.2e4;
        }
        for (const [d, c] of verso ? [[depth, 0] as const] : depths) {
          go(option, placed + fit, { used: 0, verso: !verso, depth: d, cost: cost + penalty + c });
        }
      }
    };
    for (const place of places.values()) {
      block.options.forEach(({ cost }, i) => go(i, 0, { ...place, cost: place.cost + cost }));
    }
    places = next;
  });
  return Math.min(...[...places.values()].map((p) => p.cost + Math.max(0, 6 - p.used) * 1.5e4));
}

/** What a plan costs, by leaving the paginator no choice but to follow it. */
function costOf(blocks: FlowBlock[], full: number): number {
  const pages = finish(paginate(blocks, { lines: full, startsOn: 'recto' }));
  const depthCost = new Map([
    [full, 0],
    [full - 1, 5000],
    [full + 1, 7000],
    [full - 2, 6e4],
  ]);
  let cost = Math.max(0, 6 - pages.at(-1)!.used) * 1.5e4;
  pages.forEach((page, i) => {
    const verso = i % 2 === 1;
    if (i === 0 || verso) cost += depthCost.get(page.depth)!;
    if (i > 0 && !verso && i > 1) expect(page.depth).toBe(pages[i - 1]!.depth);
    for (const { block: b, option, from, to } of page.placements) {
      const block = blocks[b]!;
      const { lines, cost: own } = block.options[option]!;
      if (from === 0) cost += own;
      if (to === lines) continue;
      if (from === 0 && to < block.minHead) cost += 4e5;
      if (lines - to < block.minTail) cost += 4e5;
      if (block.endsInHyphen?.(option, to - 1)) cost += verso ? 5e3 : 1.2e4;
    }
    if (i === pages.length - 1) return;
    cost += (page.depth - page.used) * 5e5;
    const following = pages[i + 1]!.placements[0]!;
    if (following.from === 0 && blocks[following.block - 1]!.keepWithNext) cost += 6e5;
  });
  return cost;
}

describe('pagination', () => {
  it('finds the cheapest pages there are, for blocks shorter and longer than a page', () => {
    const roll = dice(11);
    for (let chapter = 0; chapter < 150; chapter++) {
      const full = 7 + roll(4);
      const blocks = Array.from({ length: 1 + roll(4) }, () => {
        const lines = 1 + roll(roll(3) === 0 ? full * 3 : 9);
        const salt = roll(100);
        return text([], {
          options: Array.from({ length: 1 + roll(2) }, (_, i) => ({
            lines: lines + i,
            cost: roll(9000),
          })),
          ...(roll(5) === 0 && { keepWithNext: true }),
          endsInHyphen: (option, line) => (salt + option * 7 + line * 13) % 5 === 0,
        });
      });
      expect(costOf(blocks, full), `chapter ${chapter}`).toBe(leastCost(blocks, full));
    }
  });

  it('takes time in proportion to the length of a block, however many pages that fills', () => {
    const steps = (pages: number) =>
      stepsOf(
        paginate([text([5, 6]), text([0, 1, 2].map((n) => 31 * pages + n)), text([9])], {
          lines: 31,
          startsOn: 'recto',
        }),
        20_000,
      ).steps;
    expect(steps(80)).toBeLessThan(2.2 * steps(40));
  });
});

describe('text that fills many pages without a break', async () => {
  const typesetter = await createTypesetter({ loadFont: loadBundledFont });
  const words = 'the garden was considerable and evening light remembered every quiet letter'.split(
    ' ',
  );
  const prose = (length: number): string => {
    const roll = dice(5);
    let result = '';
    while (result.length < length) result += words[roll(words.length)] + (roll(12) ? ' ' : '. ');
    return result.trim();
  };
  const paragraph = (length: number): Block => ({
    type: 'paragraph',
    inlines: [{ text: prose(length) }],
  });
  const kinds: Record<string, (length: number) => Block> = {
    paragraph,
    'list item': (n) => ({ type: 'list', marker: 'bullet', items: [{ blocks: [paragraph(n)] }] }),
    'table cell': (n) => ({ type: 'table', rows: [[[{ text: 'A' }], [{ text: prose(n) }]]] }),
    'line of code': (n) => ({ type: 'code', text: 'x'.repeat(n) }),
    callout: (n) => ({ type: 'callout', blocks: [paragraph(n)] }),
    'string of letters': (n) => ({ type: 'paragraph', inlines: [{ text: 'x'.repeat(n) }] }),
  };
  const set = (block: Block, limit?: number) => {
    const book: Book = {
      meta: { title: 'Long', author: 'Nobody', language: 'en' },
      sections: [{ id: 'one', kind: 'chapter', label: 'I', blocks: [paragraph(300), block] }],
    };
    return stepsOf(typesetter.layoutSteps(book), limit);
  };

  it.each(Object.keys(kinds))(
    'sets a %s in steps that grow with its length',
    (kind) => {
      const short = set(kinds[kind]!(5000));
      const long = set(kinds[kind]!(20_000), short.steps * 8);
      expect(long.value.pages.length).toBeGreaterThanOrEqual(10);
    },
    60_000,
  );
});
