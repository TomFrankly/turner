/** Longest step given to the simulation, s. Where all frames are slower than this it plays in slow motion. */
const MAX_STEP = 0.1;
/** No frame is taken for a hitch that is shorter than this, s. */
const SHORT = 1 / 30;

/**
 * How far to move things on in each frame. After a single long frame they go on from where they were seen last,
 * instead of jumping to where they would have been; on a device that is always slow they keep their speed.
 */
export class Pace {
  #usual = 1 / 60;

  /** @param elapsed seconds since the last frame */
  step(elapsed: number): number {
    const time = Math.min(MAX_STEP, Math.max(0, elapsed));
    const step = Math.min(time, Math.max(SHORT, 1.5 * this.#usual));
    this.#usual += (time - this.#usual) * 0.25;
    return step;
  }
}
