import { TRAVEL } from './layout.ts';

/** Steps of the simulation, s. */
const STEP = 1 / 240;
/** Time for a hand to take hold, s. */
const GRIP = 0.28;
/** A drawer sent on its way: stiffness as a frequency, 1/s, and damping as a share of the critical. */
const PULL = { rate: 6.2, damping: 0.8 };
const PUSH = { rate: 6, damping: 0.86 };
/** The stop at the end of the runners is sprung, and gives a little. */
const STOP = { rate: 34, damping: 0.42 };

export type RunnerEvent = 'stop' | 'shut';

/** A loaded drawer on runners: slow to start, and brought to rest by a soft stop. */
export class Runner {
  /** How far out it is, cm. */
  x = 0;
  speed = 0;
  /** cm/s², for what is inside. */
  acceleration = 0;
  private out = false;
  private held = 0;
  private struck = false;

  get isOut(): boolean {
    return this.out;
  }

  get atRest(): boolean {
    return this.speed === 0 && this.x === (this.out ? TRAVEL : 0);
  }

  send(out: boolean): void {
    if (out === this.out) return;
    this.out = out;
    this.held = 0;
    this.struck = false;
  }

  snap(out = this.out): void {
    this.out = out;
    this.x = out ? TRAVEL : 0;
    this.speed = this.acceleration = 0;
  }

  /** Reports the moment at which it meets the stop or the frame, with the speed. */
  step(dt: number, report?: (event: RunnerEvent, speed: number) => void): void {
    if (this.atRest) {
      this.acceleration = 0;
      return;
    }
    const before = this.speed;
    const goal = this.out ? TRAVEL + 1 : 0;
    const { rate, damping } = this.out ? PULL : PUSH;
    let left = dt;
    while (left > 1e-6) {
      const h = Math.min(STEP, left);
      left -= h;
      this.held += h;
      const grip = Math.min(1, this.held / GRIP);
      let a = grip * grip * rate * rate * (goal - this.x) - 2 * damping * rate * this.speed;
      if (this.x > TRAVEL) {
        a -= STOP.rate ** 2 * (this.x - TRAVEL) + 2 * STOP.damping * STOP.rate * this.speed;
        if (this.out && !this.struck) {
          this.struck = true;
          report?.('stop', this.speed);
        }
      }
      this.speed += a * h;
      this.x += this.speed * h;
      if (this.x < 0) {
        if (!this.struck) report?.('shut', -this.speed);
        this.struck = true;
        this.x = 0;
        this.speed *= -0.16;
      }
    }
    this.acceleration = (this.speed - before) / Math.max(dt, 1e-3);
    const rest = this.out ? TRAVEL : 0;
    if (Math.abs(this.speed) < 0.35 && Math.abs(this.x - rest) < 0.06 && this.held > GRIP)
      this.snap();
  }
}
