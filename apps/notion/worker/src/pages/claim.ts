import { randomUUID } from 'node:crypto';

/**
 * Notion has no locks, and two runs may hear of the same edits. So a run that is going to add text to a page says so in a
 * line among the edits, gives any other run that was about to do the same the time to be seen, and goes on only if the line
 * is still its own. Blocks leave lines that they do not know where they are.
 */
export const pace = {
  /** Longer than another run takes from reading the property to having written it, milliseconds. */
  settle: 1_500,
  poll: 2_000,
  /** What a run that was cut off can hold up others for. */
  life: 45_000,
  /** How long to wait for others before giving up. Notion then starts the run again. */
  patience: 90_000,
};

export const sleep = (time: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, time));

/** The page has been taken up by another run, or a block has written over the claim. */
export class Superseded extends Error {}

export interface ClaimedText {
  read(): Promise<string | undefined>;
  write(text: string): Promise<void>;
}

interface Line {
  turner: 'claim';
  run: string;
  until: number;
}

export class Claim {
  readonly #run = randomUUID().slice(0, 13);
  readonly #text: ClaimedText;
  isHeld = false;
  /** Whether its line may be in the property, also if Notion failed to say so. */
  isLeft = false;

  constructor(text: ClaimedText) {
    this.#text = text;
  }

  /**
   * @param seen what has just been read, and when that was asked for
   * @returns false if the property is gone
   */
  async take(seen?: { text: string; at: number }): Promise<boolean> {
    this.isHeld = false;
    const end = Date.now() + pace.patience;
    while (Date.now() < end) {
      const start = seen?.at ?? Date.now();
      const text = seen ? seen.text : await this.#text.read();
      seen = undefined;
      if (text === undefined) return false;
      const other = claimIn(text);
      if (other && other.run !== this.#run && other.until > start) {
        await sleep(pace.poll);
        continue;
      }
      await this.#write(text);
      // After a slow answer others may be as late.
      await sleep(Math.max(pace.settle, 2 * (Date.now() - start)));
      if (claimIn((await this.#text.read()) ?? '')?.run !== this.#run) continue;
      this.isHeld = true;
      return true;
    }
    throw new Error('Another run has been at work on the page for too long');
  }

  /**
   * To be called right before anything that must not be done twice. Throws `Superseded`.
   * @returns whether nothing has been written or waited for since the property was read
   */
  async check(): Promise<boolean> {
    const text = (await this.#text.read()) ?? '';
    const claim = claimIn(text);
    if (!this.isHeld || claim?.run !== this.#run) this.#lose();
    const left = claim!.until - Date.now();
    if (left > pace.life / 2) return true;
    await this.#write(text);
    if (left > pace.settle) return false;
    // It had run out, though nobody had noticed when it was read.
    await sleep(pace.settle);
    if (claimIn((await this.#text.read()) ?? '')?.run !== this.#run) this.#lose();
    return true;
  }

  #lose(): never {
    this.isHeld = false;
    throw new Superseded('Another run has taken up the page');
  }

  /** @returns the text without this run's claim, and without any that has run out */
  without(text: string): string {
    const claim = claimIn(text);
    const isOther = claim && claim.run !== this.#run && claim.until > Date.now();
    return isOther ? text : bare(text);
  }

  #write(text: string): Promise<void> {
    this.isLeft = true;
    const line: Line = { turner: 'claim', run: this.#run, until: Date.now() + pace.life };
    return this.#text.write([bare(text), JSON.stringify(line)].filter(Boolean).join('\n'));
  }
}

const START = '{"turner":"claim"';

const bare = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !line.startsWith(START))
    .join('\n');

function claimIn(text: string): Line | undefined {
  const line = text.split('\n').find((line) => line.startsWith(START));
  try {
    const claim = JSON.parse(line ?? 'null') as Line | null;
    return claim ?? undefined;
  } catch {
    return undefined;
  }
}
