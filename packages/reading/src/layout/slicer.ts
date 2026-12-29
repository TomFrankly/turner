import type { Steps } from '@turner/typeset';

/** `at once` is without a pause, for what takes less than a frame and has to be in the next one. */
export type Urgency = 'at once' | 'now' | 'soon';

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
  /** Length of a slice, ms. */
  budget: number;
  /** Set while somebody waits for all that is being done: it is then done without pauses. */
  hurried = false;
  readonly #now: Job[] = [];
  readonly #soon: Job[] = [];
  #running = false;

  constructor(budget: number) {
    this.budget = budget;
  }

  run<T>(steps: Steps<T>, urgency: Urgency, signal?: AbortSignal): Promise<T> {
    if (urgency === 'at once') return finish(steps, signal);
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
      const left = performance.now();
      await pause();
      // A job may have been waiting behind a frame that took far longer than its share.
      const waited = performance.now() - left;
      const job = this.#next()!;
      const until = performance.now() + sliceAfter(waited, this.budget);
      try {
        job.signal?.throwIfAborted();
        let step;
        do step = job.steps.next();
        while (!step.done && (this.hurried || performance.now() < until));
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

async function finish<T>(steps: Steps<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  let step;
  do step = steps.next();
  while (!step.done);
  return step.value;
}

/** Length of a frame at 60 Hz, ms. */
const FRAME = 16.7;
/** Longest slice, ms: still short of what is felt as a delay. */
const LONGEST = 45;

/**
 * Where the thread is given back within a frame's time, slices keep to their budget. Where frames take
 * longer, short slices would not make them smooth, only keep the reader waiting; so they grow in step.
 */
export function sliceAfter(waited: number, budget: number): number {
  return Math.min(Math.max(budget, LONGEST), budget + 0.5 * Math.max(0, waited - FRAME));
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
