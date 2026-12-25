import { beforeEach, describe, expect, it } from 'vitest';
import { BookModel } from '../src/book-model.ts';
import type { Flight } from '../src/leaf-ledger.ts';

const LEAVES = 100;
let events: string[];
let airborne: Map<Flight, number>;
let most: number;
let launches: number;
let model: BookModel;

function create(start = 0): BookModel {
  events = [];
  airborne = new Map();
  most = launches = 0;
  model = new BookModel(
    LEAVES,
    {
      onLaunch: (flight) => {
        launches++;
        airborne.set(flight, 0.5);
      },
      onSplit: (whole, part) => airborne.set(part, airborne.get(whole)!),
      onJump: () => {},
      onStateChange: () => events.push(model.state.phase),
      onSpreadChange: () => events.push(`spread ${model.state.spread}`),
    },
    start,
  );
  return model;
}

/** Steps the model; launched sheets land after half a second. */
function run(seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 60) {
    model.step(1 / 60);
    most = Math.max(most, airborne.size);
    for (const [flight, left] of [...airborne]) {
      if (left > 0) airborne.set(flight, left - 1 / 60);
      else {
        airborne.delete(flight);
        model.land(flight, () => {});
      }
    }
  }
}

beforeEach(() => void create());

describe('covers', () => {
  it('opens and closes through the intermediate phases', () => {
    model.open();
    expect(model.state.phase).toBe('opening');
    run(3);
    expect(model.state).toMatchObject({ phase: 'open', leftPage: null, rightPage: 0 });
    model.close();
    run(3);
    expect(model.state).toMatchObject({ phase: 'closed', cover: 'front' });
    expect(events).toEqual(['opening', 'open', 'closing', 'closed']);
    expect(model.idle).toBe(true);
  });

  it('keeps its place when shut in the middle', () => {
    create(40);
    model.open();
    run(3);
    model.close();
    run(3);
    model.open();
    run(3);
    expect(model.state).toMatchObject({ spread: 40, leftPage: 79, rightPage: 80 });
  });

  it('shuts over the last page and opens again from the back', () => {
    create(LEAVES);
    model.open();
    run(3);
    expect(model.state.rightPage).toBeNull();
    model.next();
    run(3);
    expect(model.state).toMatchObject({ phase: 'closed', cover: 'back' });
    model.next();
    run(1);
    expect(model.state.phase).toBe('closed');
    model.previous();
    run(3);
    expect(model.state.phase).toBe('open');
  });

  it('falls to the side a held cover was let go on, or thrown towards', () => {
    model.holdCover('front', 0);
    for (let i = 0; i <= 30; i++) {
      model.holdCover('front', i / 100);
      model.step(1 / 60);
    }
    model.holdCover('front', 0.3);
    run(0.5);
    model.releaseCover();
    run(3);
    expect(model.state.phase).toBe('closed');

    for (let i = 0; i <= 10; i++) {
      model.holdCover('front', i / 25);
      model.step(1 / 60);
    }
    model.releaseCover();
    run(3);
    expect(model.state.phase).toBe('open');
  });

  it('lands softly', () => {
    model.open();
    let fastest = 0;
    let touchdown = 0;
    while (model.currentPhase !== 'open') {
      const before = model.front.velocity;
      model.step(1 / 60);
      fastest = Math.max(fastest, model.front.velocity);
      if (model.front.value === 1 && !touchdown) touchdown = before;
    }
    expect(fastest).toBeGreaterThan(1);
    expect(touchdown).toBeLessThan(0.1);
  });
});

describe('turning', () => {
  it('opens a closed book before riffling to a page', () => {
    model.goToSpread(70);
    run(8);
    expect(model.state).toMatchObject({ phase: 'open', spread: 70, settled: true });
    expect(model.ledger.restingLeft).toBe(70);
    expect(launches).toBeLessThan(20);
  });

  it('keeps several sheets in the air for repeated presses and loses none', () => {
    create(10).open();
    run(3);
    for (let i = 0; i < 7; i++) {
      model.next();
      run(0.09);
    }
    expect(most).toBeGreaterThan(2);
    run(3);
    expect(model.ledger.restingLeft).toBe(17);
  });

  it('changes direction in mid-riffle and still lands exactly', () => {
    create(0).open();
    run(3);
    model.goToSpread(90);
    run(0.4);
    model.goToSpread(3);
    run(8);
    expect(model.ledger.restingLeft).toBe(3);
    expect(model.idle).toBe(true);
  });

  it('waits for pages to land before closing', () => {
    create(10).open();
    run(3);
    model.next();
    run(0.1);
    model.close();
    expect(model.state.phase).toBe('open');
    run(4);
    expect(model.state).toMatchObject({ phase: 'closed', spread: 11 });
  });

  it('leaves the spread alone when a page is picked up and put back', () => {
    create(10).open();
    run(3);
    events.length = 0;
    const flight = model.grabLeaf('right')!;
    expect(flight.first).toBe(10);
    expect(model.state).toMatchObject({ spread: 10, settled: false });
    model.next();
    run(0.5);
    expect(launches).toBe(0);
    model.releaseLeaf('right');
    model.land(flight, () => {});
    expect(model.state).toMatchObject({ spread: 10, settled: true });
    expect(events.filter((e) => e.startsWith('spread'))).toEqual([]);
  });

  it('counts a page once it is let go on the other side', () => {
    create(10).open();
    run(3);
    const flight = model.grabLeaf('left')!;
    expect(flight.first).toBe(9);
    model.releaseLeaf('right');
    expect(model.state.spread).toBe(9);
    expect(events).toContain('spread 9');
  });
});

describe('two covers', () => {
  it('shuts one of them, however quickly both are clicked', () => {
    model.open();
    run(3);
    const click = (side: 'front' | 'back') => {
      if (!model.holdCover(side, 1)) return;
      model.releaseCover();
      model.close(side);
    };
    click('back');
    click('front');
    model.close('front');
    expect(model.front.target).toBe(1);
    run(3);
    expect(model.state).toMatchObject({ phase: 'closed', cover: 'back' });
    model.goToSpread(20);
    run(4);
    expect(model.state.phase).toBe('open');
    expect([model.front.value, model.back.value]).toEqual([1, 1]);
  });
});
