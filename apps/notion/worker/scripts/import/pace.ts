import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Notion lets a workspace have 60 webhook calls a minute and 600 an hour, and refuses the others. These are for the pages
 * that an import may write in that time, of which each causes about three: it is made, its text arrives, and so does its
 * book. A third is left for what else happens in the workspace.
 */
const limits = [
  { span: 60_000, pages: 13 },
  { span: 3_600_000, pages: 133 },
];

export interface Clock {
  now(): number;
  sleep(milliseconds: number): Promise<unknown>;
}

/** Holds an import back, so that a webhook that hears of its pages is not called too often. */
export class Pace {
  readonly #clock: Clock;
  readonly #log: (line: string) => void;
  /** When the latest pages were written. */
  readonly #times: number[] = [];

  constructor(log: (line: string) => void = () => {}, clock: Clock = { now: Date.now, sleep }) {
    this.#log = log;
    this.#clock = clock;
  }

  /** How long so many pages have to wait in all, milliseconds. */
  static waits(pages: number): number {
    let wait = 0;
    let left = Math.max(0, pages - 1);
    for (const limit of limits.toReversed()) {
      wait += Math.floor(left / limit.pages) * limit.span;
      left %= limit.pages;
    }
    return wait;
  }

  /** To be awaited for each page that is written. */
  async page(): Promise<void> {
    const now = this.#clock.now();
    const until = Math.max(
      now,
      ...limits.map(({ span, pages }) => (this.#times.at(-pages) ?? -Infinity) + span),
    );
    // Those waiting for the minute to end are no news.
    if (until - now > limits[0]!.span)
      this.#log(`Waiting for ${inWords(until - now)}, as Notion limits webhook calls by the hour`);
    if (until > now) await this.#clock.sleep(until - now);
    this.#times.push(this.#clock.now());
  }

  /** For one page, however often it is written to. */
  once(): () => Promise<void> {
    let turn: Promise<void> | undefined;
    return () => (turn ??= this.page());
  }
}

/** What to expect of an import that has to wait, or nothing. */
export function forecast(pages: number): string | undefined {
  const wait = Pace.waits(pages);
  if (wait === 0) return undefined;
  return (
    `Takes ${inWords(wait)} or more if all ${pages} pages are to be written, to stay below Notion's limit of webhook ` +
    'calls. If no webhook hears of them, use --fast.'
  );
}

function inWords(milliseconds: number): string {
  const minutes = Math.ceil(milliseconds / 60_000);
  const hours = Math.floor(minutes / 60);
  return [hours > 0 && `${hours} h`, (minutes % 60 > 0 || hours === 0) && `${minutes % 60} min`]
    .filter(Boolean)
    .join(' ');
}
