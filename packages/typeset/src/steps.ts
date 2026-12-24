/**
 * Work that can be set down between any two steps, for callers that share a thread with an animation.
 * A step is short, a few words or a page of drawing; drive it with `finish`, or `next()` until the time is up.
 */
export type Steps<T> = Generator<undefined, T, undefined>;

/** Does all of the work at once. */
export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}
