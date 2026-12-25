import { describe, expect, it } from 'vitest';
import { Preparations } from '../src/warm-up.ts';

describe('Preparations', () => {
  it('does one after another, and waits where it is told to', async () => {
    const done: string[] = [];
    let arrive!: () => void;
    const delivery = new Promise<void>((resolve) => (arrive = resolve));
    const preparations = new Preparations();
    void preparations.add(
      (function* () {
        done.push('a');
        yield delivery;
        done.push('b');
      })(),
    );
    void preparations.add(
      (function* () {
        done.push('c');
      })(),
    );
    expect(preparations.step(100)).toBe(false);
    expect(preparations.step(100)).toBe(false);
    expect(done).toEqual(['a']);
    arrive();
    await delivery;
    await Promise.resolve();
    expect(preparations.step(100)).toBe(true);
    expect(done).toEqual(['a', 'b', 'c']);
    expect(preparations.finished).toBe(true);
  });

  it('does a piece at a time when time is short', () => {
    let pieces = 0;
    const preparations = new Preparations();
    void preparations.add(
      (function* () {
        for (;;) {
          pieces++;
          yield;
        }
      })(),
    );
    preparations.step(0);
    preparations.step(0);
    expect(pieces).toBe(2);
    preparations.dispose();
    expect(preparations.finished).toBe(true);
  });

  it('goes on after a failure', async () => {
    const preparations = new Preparations();
    const failure = preparations.add(
      (function* () {
        throw new Error('no such thing');
      })(),
    );
    const next = preparations.add((function* () {})());
    preparations.step(0);
    preparations.step(0);
    await expect(failure).rejects.toThrow('no such thing');
    await expect(next).resolves.toBeUndefined();
  });
});
