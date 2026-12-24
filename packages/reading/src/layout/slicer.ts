import type { Steps } from '@turner/typeset';

export type Urgency = 'now' | 'soon';

interface Job {
  steps: Steps<unknown>;
  resolve(value: never): void;
  reject(reason: unknown): void;
  signal: AbortSignal | undefined;
}

/**
 * Works through long jobs a few milliseconds at a time, giving the thread back in between. One slice
 * runs at once, whatever the number of jobs; what is wanted `now` goes before what is wanted `soon`,
 * and among jobs wanted now the newest goes first, being for the page in view.
 */
export class Slicer {
  readonly #budget: number;
  readonly #now: Job[] = [];
  readonly #soon: Job[] = [];
  #running = false;

  /** `budget` is the length of a slice, ms. */
  constructor(budget: number) {
    this.#budget = budget;
  }

  run<T>(steps: Steps<T>, urgency: Urgency, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      const job = { steps, resolve, reject, signal } as unknown as Job;
      if (urgency === 'now') this.#now.push(job);
      else this.#soon.unshift(job);
      if (!this.#running) void this.#work();
    });
  }

  async #work(): Promise<void> {
    this.#running = true;
    while (this.#next()) {
      await pause();
      const job = this.#next()!;
      const until = performance.now() + this.#budget;
      try {
        job.signal?.throwIfAborted();
        let step;
        do step = job.steps.next();
        while (!step.done && performance.now() < until);
        if (!step.done) continue;
        this.#remove(job);
        job.resolve(step.value as never);
      } catch (error) {
        this.#remove(job);
        job.reject(error);
      }
    }
    this.#running = false;
  }

  #next(): Job | undefined {
    return this.#now.at(-1) ?? this.#soon.at(-1);
  }

  #remove(job: Job): void {
    for (const jobs of [this.#now, this.#soon]) {
      const at = jobs.indexOf(job);
      if (at >= 0) jobs.splice(at, 1);
    }
  }
}

const channel = new MessageChannel();
const paused: (() => void)[] = [];
channel.port1.onmessage = () => paused.shift()?.();
// A listening port would keep a Node process, such as a test run, from ending.
(channel.port1 as { unref?(): void }).unref?.();

/**
 * Lets the browser respond and draw. Timers cost about 4 ms when nested, which leaves a frame room to
 * breathe; but in a hidden page they fire once a second, and there is no frame to consider.
 */
function pause(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      setTimeout(resolve);
    } else {
      paused.push(resolve);
      channel.port2.postMessage(0);
    }
  });
}
