import { editsWebhook } from '../../src/generated/address.ts';

/** Waits for a rest in the writing, and in any case no longer than `most`, milliseconds. */
const rest = 2_000;
const most = 10_000;
/** Notion takes 600 calls an hour from the whole workspace, its own among them. So many at once, then one in so long. */
const burst = 6;
const refill = 30_000;

/**
 * Calls the Worker to look at a page, so that it need not wait for Notion to tell it. The call can be made by anyone who
 * can open the block, so it says no more than which page. It is answered in a way that a block may not read: a call that is
 * lost is made up for by Notion's own.
 */
export class Bell {
  readonly #address: string;
  /** Since when each page has been waiting. */
  readonly #waiting = new Map<string, number>();
  #calls = burst;
  #counted = Date.now();
  #last = -Infinity;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(address: string = editsWebhook) {
    this.#address = address;
  }

  /** @param isLast there may be no time to wait */
  ring(pageId: string, isLast = false): void {
    if (!this.#address) return;
    const now = Date.now();
    if (!this.#waiting.has(pageId)) this.#waiting.set(pageId, now);
    if (isLast) this.#call(pageId);
    clearTimeout(this.#timer);
    if (this.#waiting.size === 0) return;
    const since = Math.min(...this.#waiting.values());
    this.#timer = setTimeout(
      () => this.#next(),
      Math.max(0, Math.min(now + rest, since + most) - now, this.#pause(now)),
    );
  }

  /** How long until the next call is allowed. */
  #pause(now: number): number {
    const calls = Math.floor((now - this.#counted) / refill);
    if (calls > 0) {
      this.#calls = Math.min(burst, this.#calls + calls);
      this.#counted += calls * refill;
    }
    const isSpent = this.#calls <= 0;
    return Math.max(this.#last + most - now, isSpent ? this.#counted + refill - now : 0);
  }

  #next(): void {
    const pause = this.#pause(Date.now());
    const [pageId] = this.#waiting.keys();
    if (pageId === undefined) return;
    if (pause <= 0) this.#call(pageId);
    if (this.#waiting.size > 0) this.#timer = setTimeout(() => this.#next(), Math.max(pause, most));
  }

  #call(pageId: string): void {
    this.#waiting.delete(pageId);
    if (this.#calls <= -burst) return;
    this.#calls--;
    this.#last = Date.now();
    // Anything else than plain text would have to be allowed by the Worker's address first, and it does not answer that.
    fetch(this.#address, {
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      body: pageId,
    }).catch(() => {});
  }
}
