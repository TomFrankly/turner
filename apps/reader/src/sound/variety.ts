export type Random = () => number;

/** Deals the numbers below `count` in shuffled order, for ever, and never one of them twice running. */
export class Shuffle {
  #hand: number[] = [];
  #last = -1;

  constructor(
    readonly count: number,
    private readonly random: Random = Math.random,
  ) {}

  next(): number {
    if (this.#hand.length === 0) {
      const hand = Array.from({ length: this.count }, (_, i) => i);
      for (let i = hand.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [hand[i], hand[j]] = [hand[j]!, hand[i]!];
      }
      // Dealt from the end: the first of this hand must differ from the last of the one before.
      if (hand.length > 1 && hand.at(-1) === this.#last) hand.unshift(hand.pop()!);
      this.#hand = hand;
    }
    this.#last = this.#hand.pop()!;
    return this.#last;
  }
}

export const between = (low: number, high: number, random: Random = Math.random) =>
  low + (high - low) * random();

/** A playback rate up to `semitones` above or below `rate`. */
export const detune = (rate: number, semitones: number, random: Random = Math.random) =>
  rate * 2 ** (between(-semitones, semitones, random) / 12);

/** A stretch of a longer recording. */
export interface Excerpt {
  offset: number;
  seconds: number;
}

/**
 * Picks the next stretch of a recording `total` seconds long, beginning well away from where the one
 * before it began, so that a short recording can go on for ever without settling into a loop.
 */
export function wander(
  total: number,
  previous: Excerpt | undefined,
  random: Random = Math.random,
): Excerpt {
  const seconds = Math.min(total, between(0.3, 0.5, random) * total);
  const room = total - seconds;
  if (!previous) return { offset: random() * room, seconds };
  // Leave out a stretch around the last beginning and spread the choice over the rest.
  const clearance = room / 5;
  const from = Math.max(0, previous.offset - clearance);
  const to = Math.min(room, previous.offset + clearance);
  const choice = random() * (room - (to - from));
  return { offset: choice < from ? choice : choice + (to - from), seconds };
}
