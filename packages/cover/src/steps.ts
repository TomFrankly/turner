/** Drawing that can be set down between any two steps, so that it can share a thread with an animation. */
export type Steps<T = void> = Generator<undefined, T, undefined>;

/** Does all of the work at once. */
export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/** Does the work in slices of about `budget` milliseconds, letting events and frames in between. */
export async function inSlices<T>(steps: Steps<T>, budget = 5): Promise<T> {
  let until = performance.now() + budget;
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    if (performance.now() < until) continue;
    await pause();
    until = performance.now() + budget;
  }
}

/** Unlike a timer, a message is not held back by the browser's minimum delay. */
const pause = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
